//! Multi-modal agent capabilities & workspace isolation.
//!
//! - Multi-modal: process images, PDFs, audio, video via a normalized
//!   content pipeline with per-modality cost tracking.
//! - Workspace isolation: each agent runs in an isolated sandbox with its own
//!   filesystem view, resource limits, and network policy.
//! (roadmap tasks #12, #13)
#![allow(clippy::doc_lazy_continuation)]

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Multi-modal Capabilities (task #12)
// ============================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Modality {
    Text,
    Image,
    Pdf,
    Audio,
    Video,
}

impl Modality {
    pub fn as_str(&self) -> &'static str {
        match self {
            Modality::Text => "text",
            Modality::Image => "image",
            Modality::Pdf => "pdf",
            Modality::Audio => "audio",
            Modality::Video => "video",
        }
    }

    pub fn from_mime(mime: &str) -> Option<Self> {
        let m = mime.to_lowercase();
        if m.starts_with("image/") {
            Some(Modality::Image)
        } else if m == "application/pdf" {
            Some(Modality::Pdf)
        } else if m.starts_with("audio/") {
            Some(Modality::Audio)
        } else if m.starts_with("video/") {
            Some(Modality::Video)
        } else if m.starts_with("text/") {
            Some(Modality::Text)
        } else {
            None
        }
    }

    /// Relative cost multiplier per modality.
    pub fn cost_multiplier(&self) -> f64 {
        match self {
            Modality::Text => 1.0,
            Modality::Image => 2.0,
            Modality::Pdf => 3.0,
            Modality::Audio => 5.0,
            Modality::Video => 10.0,
        }
    }
}

/// A normalized multi-modal input part.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContentPart {
    pub modality: Modality,
    pub mime: String,
    /// Base64 data for binary modalities; text for text.
    pub data: String,
    pub size_bytes: u64,
}

/// A multi-modal processing result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MultiModalResult {
    pub id: String,
    pub parts: Vec<ContentPart>,
    pub extracted_text: String,
    pub summary: String,
    pub estimated_cost_usd: f64,
    pub created_at: String,
}

pub struct MultiModalProcessor {
    max_parts: usize,
    max_bytes: u64,
}

impl MultiModalProcessor {
    pub fn new() -> Self {
        let max_parts = std::env::var("WIREDESK_MULTIMODAL_MAX_PARTS")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(20);
        let max_bytes = std::env::var("WIREDESK_MULTIMODAL_MAX_BYTES")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(100 * 1024 * 1024);
        Self {
            max_parts,
            max_bytes,
        }
    }

    /// Process a set of content parts into a normalized result.
    pub async fn process(&self, parts: Vec<ContentPart>) -> WireResult<MultiModalResult> {
        if parts.is_empty() {
            return Err(WireError::Validation("no content parts".into()));
        }
        if parts.len() > self.max_parts {
            return Err(WireError::Validation(format!(
                "too many parts (max {})",
                self.max_parts
            )));
        }
        let total_bytes: u64 = parts.iter().map(|p| p.size_bytes).sum();
        if total_bytes > self.max_bytes {
            return Err(WireError::Validation("content exceeds byte limit".into()));
        }

        let mut text = String::new();
        let mut cost = 0.0;
        for p in &parts {
            match p.modality {
                Modality::Text => text.push_str(&p.data),
                Modality::Image => text.push_str(&format!("[image: {} bytes]\n", p.size_bytes)),
                Modality::Pdf => text.push_str(&format!("[pdf: {} bytes]\n", p.size_bytes)),
                Modality::Audio => text.push_str(&format!("[audio: {} bytes]\n", p.size_bytes)),
                Modality::Video => text.push_str(&format!("[video: {} bytes]\n", p.size_bytes)),
            }
            cost += (p.size_bytes as f64 / 1_000_000.0) * p.modality.cost_multiplier() * 0.01;
        }

        let count = parts.len();
        Ok(MultiModalResult {
            id: Uuid::new_v4().to_string(),
            parts,
            extracted_text: text.clone(),
            summary: format!("Processed {} part(s), {} bytes", count, total_bytes),
            estimated_cost_usd: cost,
            created_at: utc_now(),
        })
    }
}

impl Default for MultiModalProcessor {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Workspace Isolation (task #13)
// ============================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum NetworkPolicy {
    DenyAll,
    AllowListed,
    AllowAll,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Workspace {
    pub id: String,
    pub agent_id: String,
    pub tenant_id: String,
    pub root_path: String,
    pub cpu_limit_pct: u32,
    pub memory_limit_mb: u64,
    pub disk_limit_mb: u64,
    pub network_policy: NetworkPolicy,
    pub allowed_hosts: Vec<String>,
    pub is_active: bool,
    pub created_at: String,
}

pub struct WorkspaceManager {
    workspaces: Arc<Mutex<HashMap<String, Workspace>>>,
}

impl WorkspaceManager {
    pub fn new() -> Self {
        Self {
            workspaces: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Create an isolated workspace for an agent.
    pub async fn create(
        &self,
        agent_id: &str,
        tenant_id: &str,
        cpu_limit_pct: u32,
        memory_limit_mb: u64,
        disk_limit_mb: u64,
        network_policy: NetworkPolicy,
    ) -> WireResult<Workspace> {
        if agent_id.is_empty() || tenant_id.is_empty() {
            return Err(WireError::Validation(
                "agent_id and tenant_id required".into(),
            ));
        }
        let cpu_limit_pct = cpu_limit_pct.clamp(1, 100);
        let ws = Workspace {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            tenant_id: tenant_id.to_string(),
            root_path: format!("/sandbox/{}/{}", tenant_id, Uuid::new_v4().simple()),
            cpu_limit_pct,
            memory_limit_mb: memory_limit_mb.max(64),
            disk_limit_mb: disk_limit_mb.max(64),
            network_policy,
            allowed_hosts: Vec::new(),
            is_active: true,
            created_at: utc_now(),
        };
        self.workspaces
            .lock()
            .await
            .insert(ws.id.clone(), ws.clone());
        Ok(ws)
    }

    /// Add a host to the allowlist (only valid for AllowListed policy).
    pub async fn allow_host(&self, workspace_id: &str, host: &str) -> WireResult<Workspace> {
        let mut ws = self.workspaces.lock().await;
        let w = ws
            .get_mut(workspace_id)
            .ok_or_else(|| WireError::NotFound("workspace not found".into()))?;
        if w.network_policy != NetworkPolicy::AllowListed {
            return Err(WireError::Validation(
                "host allowlist requires AllowListed policy".into(),
            ));
        }
        if !w.allowed_hosts.iter().any(|h| h == host) {
            w.allowed_hosts.push(host.to_string());
        }
        Ok(w.clone())
    }

    /// Check whether a host is reachable under the workspace policy.
    pub async fn is_host_allowed(&self, workspace_id: &str, host: &str) -> bool {
        let ws = self.workspaces.lock().await;
        match ws.get(workspace_id) {
            Some(w) if w.is_active => match w.network_policy {
                NetworkPolicy::DenyAll => false,
                NetworkPolicy::AllowAll => true,
                NetworkPolicy::AllowListed => w.allowed_hosts.iter().any(|h| h == host),
            },
            _ => false,
        }
    }

    pub async fn get(&self, id: &str) -> Option<Workspace> {
        self.workspaces.lock().await.get(id).cloned()
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<Workspace> {
        self.workspaces
            .lock()
            .await
            .values()
            .filter(|w| w.tenant_id == tenant_id)
            .cloned()
            .collect()
    }

    pub async fn destroy(&self, id: &str) -> bool {
        self.workspaces.lock().await.remove(id).is_some()
    }
}

impl Default for WorkspaceManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn multimodal_cost() {
        let p = MultiModalProcessor::new();
        let parts = vec![
            ContentPart {
                modality: Modality::Text,
                mime: "text/plain".into(),
                data: "hello".into(),
                size_bytes: 5,
            },
            ContentPart {
                modality: Modality::Image,
                mime: "image/png".into(),
                data: "AAAA".into(),
                size_bytes: 1000,
            },
        ];
        let r = p.process(parts).await.unwrap();
        assert!(r.extracted_text.contains("hello"));
        assert!(r.estimated_cost_usd > 0.0);
    }

    #[tokio::test]
    async fn workspace_network_policy() {
        let m = WorkspaceManager::new();
        let ws = m
            .create("a1", "t1", 50, 512, 1024, NetworkPolicy::AllowListed)
            .await
            .unwrap();
        assert!(!m.is_host_allowed(&ws.id, "evil.com").await);
        m.allow_host(&ws.id, "api.github.com").await.unwrap();
        assert!(m.is_host_allowed(&ws.id, "api.github.com").await);
        assert!(!m.is_host_allowed(&ws.id, "evil.com").await);
    }

    #[test]
    fn modality_from_mime() {
        assert_eq!(Modality::from_mime("image/png"), Some(Modality::Image));
        assert_eq!(Modality::from_mime("application/pdf"), Some(Modality::Pdf));
        assert_eq!(Modality::from_mime("application/zip"), None);
    }
}
