//! Agent fine-tuning pipeline.
//!
//! Collects agent traces, formats them into training datasets, and manages
//! fine-tuning jobs against OpenAI-compatible / open-model providers
//! (roadmap task #11).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Status of a fine-tuning job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum JobStatus {
    Queued,
    Formatting,
    Training,
    Completed,
    Failed,
    Cancelled,
}

impl JobStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            JobStatus::Queued => "queued",
            JobStatus::Formatting => "formatting",
            JobStatus::Training => "training",
            JobStatus::Completed => "completed",
            JobStatus::Failed => "failed",
            JobStatus::Cancelled => "cancelled",
        }
    }
}

/// A single training example (conversation format).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrainingExample {
    pub messages: Vec<TrainingMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrainingMessage {
    pub role: String, // "system" | "user" | "assistant"
    pub content: String,
}

/// A fine-tuning job.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FineTuneJob {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub base_model: String,
    pub status: JobStatus,
    pub num_examples: usize,
    pub epochs: u32,
    pub learning_rate: f64,
    pub cost_estimate_usd: f64,
    pub provider_job_id: Option<String>,
    pub fine_tuned_model: Option<String>,
    pub error: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Fine-tuning pipeline manager.
pub struct FineTuneManager {
    jobs: Arc<Mutex<HashMap<String, FineTuneJob>>>,
    /// Accumulated raw traces converted to training examples.
    traces: Arc<Mutex<Vec<TrainingExample>>>,
}

impl FineTuneManager {
    pub fn new() -> Self {
        Self {
            jobs: Arc::new(Mutex::new(HashMap::new())),
            traces: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Ingest a trace as a training example.
    pub async fn ingest_trace(&self, example: TrainingExample) -> WireResult<()> {
        if example.messages.is_empty() {
            return Err(WireError::Validation("empty training example".into()));
        }
        if example.messages.len() > 100 {
            return Err(WireError::Validation("too many messages in example".into()));
        }
        self.traces.lock().await.push(example);
        Ok(())
    }

    /// Create a fine-tuning job from accumulated traces.
    pub async fn create_job(
        &self,
        tenant_id: &str,
        name: &str,
        base_model: &str,
        epochs: u32,
        learning_rate: f64,
    ) -> WireResult<FineTuneJob> {
        if tenant_id.is_empty() || name.is_empty() {
            return Err(WireError::Validation("tenant_id and name required".into()));
        }
        if base_model.is_empty() {
            return Err(WireError::Validation("base_model required".into()));
        }
        let epochs = epochs.clamp(1, 20);
        let learning_rate = if learning_rate <= 0.0 {
            2e-5
        } else {
            learning_rate.clamp(1e-6, 1.0)
        };

        let traces = self.traces.lock().await;
        let num_examples = traces.len();
        if num_examples < 10 {
            return Err(WireError::Validation(
                "need at least 10 training examples".into(),
            ));
        }

        // Rough cost estimate: $0.008 / 1K tokens, assume 500 tokens/example.
        let est_tokens = (num_examples as f64) * 500.0 * epochs as f64;
        let cost_estimate = (est_tokens / 1000.0) * 0.008;

        let now = utc_now();
        let job = FineTuneJob {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            name: name.to_string(),
            base_model: base_model.to_string(),
            status: JobStatus::Queued,
            num_examples,
            epochs,
            learning_rate,
            cost_estimate_usd: cost_estimate,
            provider_job_id: None,
            fine_tuned_model: None,
            error: None,
            created_at: now.clone(),
            updated_at: now,
        };
        self.jobs.lock().await.insert(job.id.clone(), job.clone());
        Ok(job)
    }

    /// Advance a job's status (called by the worker when a provider responds).
    pub async fn update_status(
        &self,
        id: &str,
        status: JobStatus,
        provider_job_id: Option<&str>,
        model: Option<&str>,
        error: Option<&str>,
    ) -> WireResult<FineTuneJob> {
        let mut jobs = self.jobs.lock().await;
        let job = jobs
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("job not found".into()))?;
        job.status = status;
        job.updated_at = utc_now();
        if let Some(pj) = provider_job_id {
            job.provider_job_id = Some(pj.to_string());
        }
        if let Some(m) = model {
            job.fine_tuned_model = Some(m.to_string());
        }
        if let Some(e) = error {
            job.error = Some(e.to_string());
        }
        Ok(job.clone())
    }

    /// Get a job.
    pub async fn get(&self, id: &str) -> Option<FineTuneJob> {
        self.jobs.lock().await.get(id).cloned()
    }

    /// List jobs for a tenant.
    pub async fn list(&self, tenant_id: &str) -> Vec<FineTuneJob> {
        self.jobs
            .lock()
            .await
            .values()
            .filter(|j| j.tenant_id == tenant_id)
            .cloned()
            .collect()
    }

    /// Export accumulated traces as JSONL (training file format).
    pub async fn export_jsonl(&self) -> String {
        let traces = self.traces.lock().await;
        traces
            .iter()
            .filter_map(|t| serde_json::to_string(t).ok())
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// Number of accumulated training examples.
    pub async fn trace_count(&self) -> usize {
        self.traces.lock().await.len()
    }
}

impl Default for FineTuneManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn seed(mgr: &FineTuneManager) {
        for i in 0..12 {
            mgr.ingest_trace(TrainingExample {
                messages: vec![
                    TrainingMessage {
                        role: "user".into(),
                        content: format!("q{}", i),
                    },
                    TrainingMessage {
                        role: "assistant".into(),
                        content: format!("a{}", i),
                    },
                ],
            })
            .await
            .unwrap();
        }
    }

    #[tokio::test]
    async fn job_requires_min_examples() {
        let mgr = FineTuneManager::new();
        let err = mgr.create_job("t1", "job", "gpt-3.5", 3, 0.0).await;
        assert!(err.is_err());
    }

    #[tokio::test]
    async fn create_and_advance() {
        let mgr = FineTuneManager::new();
        seed(&mgr).await;
        let job = mgr
            .create_job("t1", "job", "gpt-3.5", 3, 2e-5)
            .await
            .unwrap();
        assert_eq!(job.num_examples, 12);
        assert!(job.cost_estimate_usd > 0.0);
        let updated = mgr
            .update_status(
                &job.id,
                JobStatus::Completed,
                Some("ft-123"),
                Some("ft:gpt-3.5:t1"),
                None,
            )
            .await
            .unwrap();
        assert_eq!(updated.status, JobStatus::Completed);
        assert_eq!(updated.fine_tuned_model.as_deref(), Some("ft:gpt-3.5:t1"));
    }
}
