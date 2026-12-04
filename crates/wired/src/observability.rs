//! Agent observability dashboard & cost anomaly detection.
//!
//! Grafana-like metrics for agent runs: counts, latency percentiles, error
//! rates, token/cost aggregation, and per-model breakdowns. Also detects cost
//! anomalies (spikes) and raises alerts (roadmap tasks #14, #95).

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// A single agent run metric sample.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunMetric {
    pub id: String,
    pub tenant_id: String,
    pub agent_id: String,
    pub model: String,
    pub tokens_in: u64,
    pub tokens_out: u64,
    pub cost_usd: f64,
    pub latency_ms: u64,
    pub success: bool,
    pub error_code: Option<String>,
    pub recorded_at: String,
}

/// Aggregated observability summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ObservabilitySummary {
    pub total_runs: u64,
    pub successful_runs: u64,
    pub failed_runs: u64,
    pub success_rate: f32,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub avg_latency_ms: u64,
    pub p50_latency_ms: u64,
    pub p95_latency_ms: u64,
    pub p99_latency_ms: u64,
    pub by_model: Vec<ModelBreakdown>,
    pub time_series: Vec<TimeBucket>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelBreakdown {
    pub model: String,
    pub runs: u64,
    pub tokens: u64,
    pub cost_usd: f64,
    pub avg_latency_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimeBucket {
    pub bucket: String, // ISO timestamp truncated to the bucket
    pub runs: u64,
    pub cost_usd: f64,
    pub tokens: u64,
}

/// A cost anomaly alert.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CostAnomaly {
    pub id: String,
    pub tenant_id: String,
    pub agent_id: Option<String>,
    pub observed_cost_usd: f64,
    pub baseline_cost_usd: f64,
    pub deviation_pct: f64,
    pub severity: String, // "warning" | "critical"
    pub message: String,
    pub created_at: String,
}

/// Agent observability manager.
pub struct ObservabilityManager {
    #[allow(dead_code)]
    config: AppConfig,
    metrics: Arc<Mutex<Vec<RunMetric>>>,
    anomalies: Arc<Mutex<Vec<CostAnomaly>>>,
    /// Rolling hourly cost baseline per tenant.
    baseline: Arc<Mutex<HashMap<String, f64>>>,
    anomaly_threshold_pct: f64,
}

impl ObservabilityManager {
    pub fn new(config: &AppConfig) -> Self {
        let threshold = std::env::var("WIREDESK_COST_ANOMALY_THRESHOLD_PCT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(200.0); // alert when cost is 3x baseline
        Self {
            config: config.clone(),
            metrics: Arc::new(Mutex::new(Vec::new())),
            anomalies: Arc::new(Mutex::new(Vec::new())),
            baseline: Arc::new(Mutex::new(HashMap::new())),
            anomaly_threshold_pct: threshold,
        }
    }

    /// Record a run metric and check for cost anomalies.
    pub async fn record(&self, metric: RunMetric) -> WireResult<()> {
        if metric.tenant_id.is_empty() || metric.agent_id.is_empty() {
            return Err(WireError::Validation(
                "tenant_id and agent_id required".into(),
            ));
        }

        // Update baseline (exponential moving average).
        let baseline = {
            let mut b = self.baseline.lock().await;
            let entry = b.entry(metric.tenant_id.clone()).or_insert(0.0);
            *entry = if *entry == 0.0 {
                metric.cost_usd
            } else {
                *entry * 0.9 + metric.cost_usd * 0.1
            };
            *entry
        };

        // Detect anomaly.
        if baseline > 0.0 {
            let deviation = ((metric.cost_usd - baseline) / baseline) * 100.0;
            if deviation > self.anomaly_threshold_pct {
                let severity = if deviation > self.anomaly_threshold_pct * 2.0 {
                    "critical"
                } else {
                    "warning"
                };
                let anomaly = CostAnomaly {
                    id: Uuid::new_v4().to_string(),
                    tenant_id: metric.tenant_id.clone(),
                    agent_id: Some(metric.agent_id.clone()),
                    observed_cost_usd: metric.cost_usd,
                    baseline_cost_usd: baseline,
                    deviation_pct: deviation,
                    severity: severity.to_string(),
                    message: format!(
                        "Cost spike detected: ${:.4} vs baseline ${:.4} ({:+.0}%)",
                        metric.cost_usd, baseline, deviation
                    ),
                    created_at: utc_now(),
                };
                self.anomalies.lock().await.push(anomaly);
            }
        }

        self.metrics.lock().await.push(metric);
        Ok(())
    }

    /// Compute an observability summary for a tenant.
    pub async fn summary(&self, tenant_id: &str) -> ObservabilitySummary {
        let metrics = self.metrics.lock().await;
        let filtered: Vec<&RunMetric> = metrics
            .iter()
            .filter(|m| m.tenant_id == tenant_id)
            .collect();

        let total_runs = filtered.len() as u64;
        let successful_runs = filtered.iter().filter(|m| m.success).count() as u64;
        let failed_runs = total_runs - successful_runs;
        let success_rate = if total_runs > 0 {
            successful_runs as f32 / total_runs as f32
        } else {
            0.0
        };
        let total_tokens: u64 = filtered.iter().map(|m| m.tokens_in + m.tokens_out).sum();
        let total_cost_usd: f64 = filtered.iter().map(|m| m.cost_usd).sum();

        let mut latencies: Vec<u64> = filtered.iter().map(|m| m.latency_ms).collect();
        latencies.sort_unstable();
        let avg_latency_ms = if latencies.is_empty() {
            0
        } else {
            latencies.iter().sum::<u64>() / latencies.len() as u64
        };

        // Per-model breakdown.
        let mut model_map: HashMap<String, (u64, u64, f64, u64)> = HashMap::new();
        for m in &filtered {
            let e = model_map.entry(m.model.clone()).or_insert((0, 0, 0.0, 0));
            e.0 += 1;
            e.1 += m.tokens_in + m.tokens_out;
            e.2 += m.cost_usd;
            e.3 += m.latency_ms;
        }
        let by_model: Vec<ModelBreakdown> = model_map
            .into_iter()
            .map(|(model, (runs, tokens, cost, lat))| ModelBreakdown {
                model,
                runs,
                tokens,
                cost_usd: cost,
                avg_latency_ms: lat.checked_div(runs).unwrap_or(0),
            })
            .collect();

        // Time series (hourly buckets).
        let mut bucket_map: HashMap<String, (u64, f64, u64)> = HashMap::new();
        for m in &filtered {
            let bucket = m
                .recorded_at
                .get(0..13)
                .unwrap_or(&m.recorded_at)
                .to_string();
            let e = bucket_map.entry(bucket).or_insert((0, 0.0, 0));
            e.0 += 1;
            e.1 += m.cost_usd;
            e.2 += m.tokens_in + m.tokens_out;
        }
        let mut time_series: Vec<TimeBucket> = bucket_map
            .into_iter()
            .map(|(bucket, (runs, cost, tokens))| TimeBucket {
                bucket,
                runs,
                cost_usd: cost,
                tokens,
            })
            .collect();
        time_series.sort_by(|a, b| a.bucket.cmp(&b.bucket));

        ObservabilitySummary {
            total_runs,
            successful_runs,
            failed_runs,
            success_rate,
            total_tokens,
            total_cost_usd,
            avg_latency_ms,
            p50_latency_ms: percentile(&latencies, 50),
            p95_latency_ms: percentile(&latencies, 95),
            p99_latency_ms: percentile(&latencies, 99),
            by_model,
            time_series,
        }
    }

    /// List recent cost anomalies for a tenant.
    pub async fn list_anomalies(&self, tenant_id: &str, limit: usize) -> Vec<CostAnomaly> {
        let anomalies = self.anomalies.lock().await;
        anomalies
            .iter()
            .filter(|a| a.tenant_id == tenant_id)
            .rev()
            .take(limit.clamp(1, 500))
            .cloned()
            .collect()
    }

    /// List all recorded metrics (for export).
    pub async fn export(&self, tenant_id: &str) -> Vec<RunMetric> {
        self.metrics
            .lock()
            .await
            .iter()
            .filter(|m| m.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for ObservabilityManager {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

/// Compute a percentile from a sorted slice.
fn percentile(sorted: &[u64], p: u32) -> u64 {
    if sorted.is_empty() {
        return 0;
    }
    let idx = ((p as usize * sorted.len()) / 100).min(sorted.len() - 1);
    sorted[idx]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn metric(tenant: &str, cost: f64, latency: u64, success: bool) -> RunMetric {
        RunMetric {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant.to_string(),
            agent_id: "a1".to_string(),
            model: "deepseek-chat".to_string(),
            tokens_in: 100,
            tokens_out: 50,
            cost_usd: cost,
            latency_ms: latency,
            success,
            error_code: None,
            recorded_at: utc_now(),
        }
    }

    #[tokio::test]
    async fn summary_aggregates() {
        let mgr = ObservabilityManager::default();
        mgr.record(metric("t1", 0.01, 100, true)).await.unwrap();
        mgr.record(metric("t1", 0.02, 300, false)).await.unwrap();
        let s = mgr.summary("t1").await;
        assert_eq!(s.total_runs, 2);
        assert_eq!(s.successful_runs, 1);
        assert!((s.success_rate - 0.5).abs() < 1e-6);
        assert_eq!(s.p50_latency_ms, 300);
    }

    #[tokio::test]
    async fn anomaly_detected_on_spike() {
        let mgr = ObservabilityManager::default();
        // Establish baseline.
        mgr.record(metric("t1", 0.01, 100, true)).await.unwrap();
        mgr.record(metric("t1", 0.01, 100, true)).await.unwrap();
        // Large spike.
        mgr.record(metric("t1", 1.0, 100, true)).await.unwrap();
        let anomalies = mgr.list_anomalies("t1", 10).await;
        assert!(!anomalies.is_empty());
        assert!(anomalies[0].deviation_pct > 0.0);
    }
}
