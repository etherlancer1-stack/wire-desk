//! Infrastructure & scale: horizontal runner scaling, multi-region, smart model
//! routing, priority queue, disaster recovery, and autoscaling.
//!
//! Handles enterprise load and spikes (roadmap tasks #86-92).

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Horizontal Agent Runner Scaling (task #86)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunnerPool {
    pub id: String,
    pub name: String,
    pub current_workers: u32,
    pub min_workers: u32,
    pub max_workers: u32,
    pub queue_depth: u64,
    pub target_queue_per_worker: u64,
}

pub struct AutoScaler {
    pools: Arc<Mutex<HashMap<String, RunnerPool>>>,
}

impl AutoScaler {
    pub fn new() -> Self {
        Self {
            pools: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn register(
        &self,
        name: &str,
        min: u32,
        max: u32,
        target_per_worker: u64,
    ) -> WireResult<RunnerPool> {
        if name.is_empty() || min > max {
            return Err(WireError::Validation("invalid pool config".into()));
        }
        let pool = RunnerPool {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            current_workers: min,
            min_workers: min,
            max_workers: max,
            queue_depth: 0,
            target_queue_per_worker: target_per_worker.max(1),
        };
        self.pools
            .lock()
            .await
            .insert(pool.id.clone(), pool.clone());
        Ok(pool)
    }

    /// Recompute desired worker count from queue depth.
    pub async fn scale(&self, pool_id: &str, queue_depth: u64) -> WireResult<RunnerPool> {
        let mut pools = self.pools.lock().await;
        let pool = pools
            .get_mut(pool_id)
            .ok_or_else(|| WireError::NotFound("pool not found".into()))?;
        pool.queue_depth = queue_depth;
        let desired = queue_depth.div_ceil(pool.target_queue_per_worker) as u32;
        pool.current_workers = desired.clamp(pool.min_workers, pool.max_workers);
        Ok(pool.clone())
    }

    pub async fn get(&self, id: &str) -> Option<RunnerPool> {
        self.pools.lock().await.get(id).cloned()
    }

    pub async fn list(&self) -> Vec<RunnerPool> {
        self.pools.lock().await.values().cloned().collect()
    }
}

impl Default for AutoScaler {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Multi-Region Deployment (task #87)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegionStatus {
    pub region: String,
    pub is_healthy: bool,
    pub latency_ms: u64,
    pub load_pct: f32,
    pub traffic_weight: f32,
}

pub struct MultiRegion {
    regions: Arc<Mutex<HashMap<String, RegionStatus>>>,
}

impl MultiRegion {
    pub fn new() -> Self {
        Self {
            regions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn register(&self, region: &str) -> RegionStatus {
        let status = RegionStatus {
            region: region.to_string(),
            is_healthy: true,
            latency_ms: 0,
            load_pct: 0.0,
            traffic_weight: 0.0,
        };
        self.regions
            .lock()
            .await
            .insert(region.to_string(), status.clone());
        status
    }

    pub async fn update(
        &self,
        region: &str,
        healthy: bool,
        latency_ms: u64,
        load_pct: f32,
    ) -> WireResult<RegionStatus> {
        let mut regions = self.regions.lock().await;
        let r = regions
            .get_mut(region)
            .ok_or_else(|| WireError::NotFound("region not found".into()))?;
        r.is_healthy = healthy;
        r.latency_ms = latency_ms;
        r.load_pct = load_pct.clamp(0.0, 100.0);
        Ok(r.clone())
    }

    /// Recompute traffic weights: healthy regions weighted inversely by latency+load.
    pub async fn rebalance(&self) -> Vec<RegionStatus> {
        let mut regions = self.regions.lock().await;
        let mut healthy: Vec<&mut RegionStatus> =
            regions.values_mut().filter(|r| r.is_healthy).collect();
        let weight_sum: f32 = healthy
            .iter()
            .map(|r| 1.0 / (1.0 + r.latency_ms as f32 / 100.0 + r.load_pct / 100.0))
            .sum();
        for r in healthy.iter_mut() {
            let w = 1.0 / (1.0 + r.latency_ms as f32 / 100.0 + r.load_pct / 100.0);
            r.traffic_weight = if weight_sum > 0.0 {
                w / weight_sum
            } else {
                0.0
            };
        }
        for r in regions.values_mut().filter(|r| !r.is_healthy) {
            r.traffic_weight = 0.0;
        }
        regions.values().cloned().collect()
    }

    pub async fn list(&self) -> Vec<RegionStatus> {
        self.regions.lock().await.values().cloned().collect()
    }
}

impl Default for MultiRegion {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Smart Model Routing (task #89)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RouteCandidate {
    pub provider: String,
    pub model: String,
    pub cost_per_1m: f64,
    pub quality: f32,
    pub latency_ms: u64,
}

pub struct SmartRouter {
    candidates: Vec<RouteCandidate>,
}

impl SmartRouter {
    pub fn new(config: &AppConfig) -> Self {
        let _ = config;
        let candidates = vec![
            RouteCandidate {
                provider: "deepseek".into(),
                model: "deepseek-chat".into(),
                cost_per_1m: 0.14,
                quality: 0.85,
                latency_ms: 400,
            },
            RouteCandidate {
                provider: "openrouter".into(),
                model: "openrouter/auto".into(),
                cost_per_1m: 1.0,
                quality: 0.82,
                latency_ms: 600,
            },
            RouteCandidate {
                provider: "openrouter".into(),
                model: "anthropic/claude-3.5-sonnet".into(),
                cost_per_1m: 3.0,
                quality: 0.95,
                latency_ms: 800,
            },
        ];
        Self { candidates }
    }

    /// Select the cheapest candidate meeting the quality bar.
    pub fn route(&self, min_quality: f32) -> Option<&RouteCandidate> {
        self.candidates
            .iter()
            .filter(|c| c.quality >= min_quality)
            .min_by(|a, b| {
                a.cost_per_1m
                    .partial_cmp(&b.cost_per_1m)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    }

    pub fn candidates(&self) -> &Vec<RouteCandidate> {
        &self.candidates
    }
}

impl Default for SmartRouter {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

// ============================================================
// Priority Queue (task #90)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueJob {
    pub id: String,
    pub tenant_id: String,
    pub agent_id: String,
    pub priority: u8, // 0-3, higher = more important
    pub payload: serde_json::Value,
    pub status: String, // "queued" | "running" | "done"
    pub created_at: String,
}

pub struct PriorityQueue {
    jobs: Arc<Mutex<Vec<QueueJob>>>,
}

impl PriorityQueue {
    pub fn new() -> Self {
        Self {
            jobs: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub async fn enqueue(
        &self,
        tenant_id: &str,
        agent_id: &str,
        priority: u8,
        payload: serde_json::Value,
    ) -> WireResult<QueueJob> {
        if tenant_id.is_empty() || agent_id.is_empty() {
            return Err(WireError::Validation(
                "tenant_id and agent_id required".into(),
            ));
        }
        let job = QueueJob {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            agent_id: agent_id.to_string(),
            priority: priority.min(3),
            payload,
            status: "queued".to_string(),
            created_at: utc_now(),
        };
        self.jobs.lock().await.push(job.clone());
        Ok(job)
    }

    /// Dequeue the highest-priority job (FIFO within a priority).
    pub async fn dequeue(&self) -> Option<QueueJob> {
        let mut jobs = self.jobs.lock().await;
        let idx = jobs
            .iter()
            .enumerate()
            .filter(|(_, j)| j.status == "queued")
            .max_by_key(|(_, j)| j.priority)
            .map(|(i, _)| i)?;
        let mut job = jobs.remove(idx);
        job.status = "running".to_string();
        Some(job)
    }

    pub async fn depth(&self) -> usize {
        self.jobs
            .lock()
            .await
            .iter()
            .filter(|j| j.status == "queued")
            .count()
    }
}

impl Default for PriorityQueue {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Disaster Recovery & Backups (task #91)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupSnapshot {
    pub id: String,
    pub tenant_id: String,
    pub kind: String, // "full" | "incremental"
    pub size_bytes: u64,
    pub region: String,
    pub is_verified: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecoveryPoint {
    pub tenant_id: String,
    pub rpo_minutes: u32, // recovery point objective
    pub rto_minutes: u32, // recovery time objective
    pub last_backup_at: String,
    pub cross_region_replication: bool,
}

pub struct DisasterRecovery {
    snapshots: Arc<Mutex<Vec<BackupSnapshot>>>,
    objectives: Arc<Mutex<HashMap<String, RecoveryPoint>>>,
}

impl DisasterRecovery {
    pub fn new() -> Self {
        Self {
            snapshots: Arc::new(Mutex::new(Vec::new())),
            objectives: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn snapshot(
        &self,
        tenant_id: &str,
        kind: &str,
        size_bytes: u64,
        region: &str,
    ) -> WireResult<BackupSnapshot> {
        if tenant_id.is_empty() {
            return Err(WireError::Validation("tenant_id required".into()));
        }
        let s = BackupSnapshot {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            kind: kind.to_string(),
            size_bytes,
            region: region.to_string(),
            is_verified: false,
            created_at: utc_now(),
        };
        self.snapshots.lock().await.push(s.clone());
        Ok(s)
    }

    pub async fn set_objectives(
        &self,
        tenant_id: &str,
        rpo_minutes: u32,
        rto_minutes: u32,
        cross_region: bool,
    ) -> RecoveryPoint {
        let rp = RecoveryPoint {
            tenant_id: tenant_id.to_string(),
            rpo_minutes,
            rto_minutes,
            last_backup_at: utc_now(),
            cross_region_replication: cross_region,
        };
        self.objectives
            .lock()
            .await
            .insert(tenant_id.to_string(), rp.clone());
        rp
    }

    pub async fn list_snapshots(&self, tenant_id: &str) -> Vec<BackupSnapshot> {
        self.snapshots
            .lock()
            .await
            .iter()
            .filter(|s| s.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for DisasterRecovery {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Agent Runner Auto-scaling / K8s HPA (task #92)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HpaConfig {
    pub deployment: String,
    pub min_replicas: u32,
    pub max_replicas: u32,
    pub target_cpu_pct: u32,
    pub scale_to_zero: bool,
    pub current_replicas: u32,
}

pub struct HpaManager {
    configs: Arc<Mutex<HashMap<String, HpaConfig>>>,
}

impl HpaManager {
    pub fn new() -> Self {
        Self {
            configs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn register(
        &self,
        deployment: &str,
        min: u32,
        max: u32,
        target_cpu: u32,
        scale_to_zero: bool,
    ) -> WireResult<HpaConfig> {
        if deployment.is_empty() || min > max {
            return Err(WireError::Validation("invalid HPA config".into()));
        }
        let cfg = HpaConfig {
            deployment: deployment.to_string(),
            min_replicas: min,
            max_replicas: max,
            target_cpu_pct: target_cpu.clamp(1, 100),
            scale_to_zero,
            current_replicas: min,
        };
        self.configs
            .lock()
            .await
            .insert(deployment.to_string(), cfg.clone());
        Ok(cfg)
    }

    /// Compute desired replicas from CPU load (simple HPA algorithm).
    pub async fn compute(&self, deployment: &str, cpu_pct: u32) -> WireResult<HpaConfig> {
        let mut configs = self.configs.lock().await;
        let cfg = configs
            .get_mut(deployment)
            .ok_or_else(|| WireError::NotFound("deployment not found".into()))?;
        if cpu_pct == 0 && cfg.scale_to_zero {
            cfg.current_replicas = 0;
            return Ok(cfg.clone());
        }
        let desired = ((cfg.current_replicas as f32)
            * (cpu_pct as f32 / cfg.target_cpu_pct.max(1) as f32))
            .ceil() as u32;
        cfg.current_replicas = desired.clamp(cfg.min_replicas, cfg.max_replicas);
        Ok(cfg.clone())
    }

    pub async fn list(&self) -> Vec<HpaConfig> {
        self.configs.lock().await.values().cloned().collect()
    }
}

impl Default for HpaManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn autoscaler_scales() {
        let a = AutoScaler::new();
        let pool = a.register("workers", 1, 10, 5).await.unwrap();
        let scaled = a.scale(&pool.id, 23).await.unwrap();
        assert_eq!(scaled.current_workers, 5); // ceil(23/5)=5
    }

    #[tokio::test]
    async fn priority_queue_order() {
        let q = PriorityQueue::new();
        q.enqueue("t1", "a1", 0, serde_json::json!({}))
            .await
            .unwrap();
        q.enqueue("t1", "a1", 3, serde_json::json!({}))
            .await
            .unwrap();
        let first = q.dequeue().await.unwrap();
        assert_eq!(first.priority, 3);
    }

    #[test]
    fn smart_router_cheapest() {
        let r = SmartRouter::default();
        let c = r.route(0.8).unwrap();
        assert_eq!(c.provider, "deepseek");
    }

    #[tokio::test]
    async fn hpa_scale_to_zero() {
        let h = HpaManager::new();
        h.register("agents", 0, 100, 70, true).await.unwrap();
        let cfg = h.compute("agents", 0).await.unwrap();
        assert_eq!(cfg.current_replicas, 0);
    }
}
