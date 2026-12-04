//! Persistent agent memory with vector embeddings.
//!
//! Agents remember context across sessions using embeddings + cosine similarity
//! search. Memory tiers (1GB / 10GB / 100GB) are enforced by the billing layer.
//! This is a core differentiator vs single-agent tools (roadmap task #3).

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// A stored memory record with its embedding vector.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryRecord {
    pub id: String,
    pub tenant_id: String,
    pub agent_id: String,
    pub session_id: Option<String>,
    pub content: String,
    pub embedding: Vec<f32>,
    pub metadata: HashMap<String, String>,
    pub importance: f32, // 0.0-1.0, decays over time
    pub access_count: u64,
    pub created_at: String,
    pub last_accessed_at: String,
}

/// A memory tier with storage limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MemoryTier {
    Standard, // 1 GB
    Plus,     // 10 GB
    Ultimate, // 100 GB
}

impl MemoryTier {
    pub fn byte_limit(&self) -> u64 {
        match self {
            MemoryTier::Standard => 1_073_741_824,   // 1 GB
            MemoryTier::Plus => 10_737_418_240,      // 10 GB
            MemoryTier::Ultimate => 107_374_182_400, // 100 GB
        }
    }

    pub fn max_records(&self) -> usize {
        match self {
            MemoryTier::Standard => 100_000,
            MemoryTier::Plus => 1_000_000,
            MemoryTier::Ultimate => 10_000_000,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            MemoryTier::Standard => "standard",
            MemoryTier::Plus => "plus",
            MemoryTier::Ultimate => "ultimate",
        }
    }
}

/// A memory search result with relevance score.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemorySearchResult {
    pub record: MemoryRecord,
    pub score: f32, // cosine similarity 0.0-1.0
}

/// Persistent agent memory manager with vector search.
pub struct MemoryManager {
    #[allow(dead_code)]
    config: AppConfig,
    records: Arc<Mutex<HashMap<String, MemoryRecord>>>,
    /// Simple inverted index: agent_id -> record ids (for fast filtering).
    index: Arc<Mutex<HashMap<String, Vec<String>>>>,
}

impl MemoryManager {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            records: Arc::new(Mutex::new(HashMap::new())),
            index: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Store a new memory with its embedding.
    #[allow(clippy::too_many_arguments)]
    pub async fn store(
        &self,
        tenant_id: &str,
        agent_id: &str,
        session_id: Option<&str>,
        content: &str,
        embedding: Vec<f32>,
        metadata: HashMap<String, String>,
        importance: f32,
    ) -> WireResult<MemoryRecord> {
        if tenant_id.is_empty() || agent_id.is_empty() {
            return Err(WireError::Validation(
                "tenant_id and agent_id required".into(),
            ));
        }
        if content.is_empty() || content.len() > 100_000 {
            return Err(WireError::Validation(
                "content must be 1-100000 chars".into(),
            ));
        }
        if embedding.is_empty() {
            return Err(WireError::Validation("embedding required".into()));
        }
        let importance = importance.clamp(0.0, 1.0);

        let now = utc_now();
        let record = MemoryRecord {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            agent_id: agent_id.to_string(),
            session_id: session_id.map(|s| s.to_string()),
            content: content.to_string(),
            embedding,
            metadata,
            importance,
            access_count: 0,
            created_at: now.clone(),
            last_accessed_at: now,
        };

        self.records
            .lock()
            .await
            .insert(record.id.clone(), record.clone());
        self.index
            .lock()
            .await
            .entry(agent_id.to_string())
            .or_default()
            .push(record.id.clone());

        Ok(record)
    }

    /// Search memories by cosine similarity.
    pub async fn search(
        &self,
        agent_id: &str,
        query_embedding: &[f32],
        limit: usize,
        min_score: f32,
    ) -> Vec<MemorySearchResult> {
        let limit = limit.clamp(1, 200);
        let ids = self
            .index
            .lock()
            .await
            .get(agent_id)
            .cloned()
            .unwrap_or_default();
        let records = self.records.lock().await;

        let mut results: Vec<MemorySearchResult> = ids
            .iter()
            .filter_map(|id| records.get(id))
            .map(|record| {
                let score = cosine_similarity(query_embedding, &record.embedding);
                MemorySearchResult {
                    record: record.clone(),
                    score,
                }
            })
            .filter(|r| r.score >= min_score)
            .collect();

        results.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        results.truncate(limit);

        // Update access counts (fire-and-forget style within lock scope).
        drop(records);
        let mut records = self.records.lock().await;
        for r in &results {
            if let Some(rec) = records.get_mut(&r.record.id) {
                rec.access_count += 1;
                rec.last_accessed_at = utc_now();
            }
        }

        results
    }

    /// Get a memory by ID.
    pub async fn get(&self, id: &str) -> Option<MemoryRecord> {
        self.records.lock().await.get(id).cloned()
    }

    /// Delete a memory.
    pub async fn delete(&self, id: &str) -> bool {
        let removed = self.records.lock().await.remove(id).is_some();
        if removed {
            let mut index = self.index.lock().await;
            for ids in index.values_mut() {
                ids.retain(|x| x != id);
            }
        }
        removed
    }

    /// List memories for an agent.
    pub async fn list(&self, agent_id: &str, limit: usize) -> Vec<MemoryRecord> {
        let ids = self
            .index
            .lock()
            .await
            .get(agent_id)
            .cloned()
            .unwrap_or_default();
        let records = self.records.lock().await;
        ids.iter()
            .filter_map(|id| records.get(id).cloned())
            .take(limit.clamp(1, 500))
            .collect()
    }

    /// Compute storage usage for a tenant.
    pub async fn usage(&self, tenant_id: &str) -> (u64, usize) {
        let records = self.records.lock().await;
        let mut bytes = 0u64;
        let mut count = 0usize;
        for r in records.values().filter(|r| r.tenant_id == tenant_id) {
            bytes += r.content.len() as u64 + (r.embedding.len() * 4) as u64;
            count += 1;
        }
        (bytes, count)
    }

    /// Enforce a tier's storage limit; returns error when exceeded.
    pub async fn check_quota(&self, tenant_id: &str, tier: MemoryTier) -> WireResult<()> {
        let (bytes, count) = self.usage(tenant_id).await;
        if bytes >= tier.byte_limit() {
            return Err(WireError::QuotaExceeded(format!(
                "memory byte limit reached for tier {}",
                tier.as_str()
            )));
        }
        if count >= tier.max_records() {
            return Err(WireError::QuotaExceeded(format!(
                "memory record limit reached for tier {}",
                tier.as_str()
            )));
        }
        Ok(())
    }

    /// Decay importance of old, rarely-accessed memories (housekeeping).
    pub async fn decay(&self, factor: f32) -> usize {
        let mut records = self.records.lock().await;
        let mut affected = 0;
        for r in records.values_mut() {
            if r.access_count < 3 {
                r.importance = (r.importance * factor).max(0.05);
                affected += 1;
            }
        }
        affected
    }
}

impl Default for MemoryManager {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

/// Compute cosine similarity between two vectors.
/// Returns 0.0 if dimensions mismatch or either vector is empty.
pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() || a.is_empty() {
        return 0.0;
    }
    let mut dot = 0.0f32;
    let mut norm_a = 0.0f32;
    let mut norm_b = 0.0f32;
    for i in 0..a.len() {
        dot += a[i] * b[i];
        norm_a += a[i] * a[i];
        norm_b += b[i] * b[i];
    }
    if norm_a == 0.0 || norm_b == 0.0 {
        return 0.0;
    }
    dot / (norm_a.sqrt() * norm_b.sqrt())
}

/// Deterministic local embedding generator (bag-of-words hashing).
///
/// Used when no external embedding provider is configured. Produces a
/// fixed-dimension vector from token hashing so cosine similarity still
/// captures lexical overlap. Production deployments should use a real
/// embedding model via `WIREDESK_EMBEDDING_MODEL`.
pub fn local_embed(text: &str, dim: usize) -> Vec<f32> {
    let dim = dim.max(16);
    let mut v = vec![0.0f32; dim];
    for token in text.to_lowercase().split_whitespace() {
        let mut h: u64 = 1469598103934665603;
        for byte in token.bytes() {
            h ^= byte as u64;
            h = h.wrapping_mul(1099511628211);
        }
        let idx = (h % dim as u64) as usize;
        v[idx] += 1.0;
    }
    // L2 normalize.
    let norm: f32 = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        for x in &mut v {
            *x /= norm;
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cosine_identical_is_one() {
        let v = vec![1.0, 2.0, 3.0];
        assert!((cosine_similarity(&v, &v) - 1.0).abs() < 1e-6);
    }

    #[test]
    fn cosine_orthogonal_is_zero() {
        let a = vec![1.0, 0.0];
        let b = vec![0.0, 1.0];
        assert!(cosine_similarity(&a, &b).abs() < 1e-6);
    }

    #[test]
    fn local_embed_is_normalized() {
        let v = local_embed("hello world hello", 64);
        let norm: f32 = v.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-5);
    }

    #[tokio::test]
    async fn store_and_search() {
        let mgr = MemoryManager::default();
        let e1 = local_embed("the cat sat on the mat", 64);
        let e2 = local_embed("quantum physics research paper", 64);
        mgr.store(
            "t1",
            "a1",
            None,
            "the cat sat on the mat",
            e1,
            HashMap::new(),
            0.8,
        )
        .await
        .unwrap();
        mgr.store(
            "t1",
            "a1",
            None,
            "quantum physics research paper",
            e2,
            HashMap::new(),
            0.5,
        )
        .await
        .unwrap();

        let q = local_embed("cat on mat", 64);
        let results = mgr.search("a1", &q, 10, 0.0).await;
        assert_eq!(results.len(), 2);
        assert!(results[0].score >= results[1].score);
    }
}
