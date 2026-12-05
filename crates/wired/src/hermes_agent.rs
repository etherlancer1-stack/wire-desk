//! Fully native Hermes agent (catalog feature `orchestration::hermes_agent`).
//!
//! A complete, self-contained agent — no external gateway required:
//! goal → LLM planning → tool loop → persisted run + trace + metrics.
//! Built on the same tested engine as the rest of Wire Desk (`AgentEngine`).

use crate::agent::AgentEngine;
use crate::config::AppConfig;
use crate::error::WireResult;
use crate::models::{utc_now, AgentRun, NewAgentRun, NewWorkspace};
use crate::repository::Repository;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// Request body for a Hermes agent run.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct HermesAgentRunReq {
    pub goal: String,
    pub workspace_id: String,
}

/// The full result of a Hermes agent run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesRunResult {
    pub run_id: String,
    pub tenant_id: String,
    pub workspace_id: String,
    pub goal: String,
    pub status: String,
    pub final_output: String,
    pub iterations: i64,
    pub tokens_in: i64,
    pub tokens_out: i64,
    pub cost_usd: f64,
    pub error: Option<String>,
    pub trace: Vec<serde_json::Value>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
}

/// A fully working native Hermes agent.
pub struct HermesAgent {
    engine: AgentEngine,
    repo: Repository,
}

impl HermesAgent {
    pub fn new(config: Arc<AppConfig>, repo: Repository) -> Self {
        let engine = AgentEngine::new(config, repo.clone());
        Self { engine, repo }
    }

    /// Run a Hermes agent goal to completion, persisting the run and its trace.
    pub async fn run_goal(
        &self,
        tenant_id: &str,
        goal: &str,
        workspace_id: &str,
    ) -> WireResult<HermesRunResult> {
        // Ensure a DB workspace exists (agent_runs.workspace_id is a FK).
        // If the caller didn't supply a valid one, auto-create it.
        let workspace_id =
            if !workspace_id.is_empty() && self.repo.get_workspace_by_id(workspace_id)?.is_some() {
                workspace_id.to_string()
            } else {
                let ws = self.repo.create_workspace(
                    &NewWorkspace {
                        name: "Hermes Workspace".to_string(),
                        description: Some("Auto-created for a Hermes agent run".to_string()),
                        scope_allowlist: None,
                        rate_limit_rps: None,
                    },
                    tenant_id,
                )?;
                ws.id
            };

        let run = self.repo.create_agent_run(
            tenant_id,
            &NewAgentRun {
                goal: goal.to_string(),
                workspace_id,
                idempotency_key: None,
            },
        )?;

        let outcome = self.engine.run(&run).await?;

        Ok(HermesRunResult {
            run_id: run.id.clone(),
            tenant_id: run.tenant_id.clone(),
            workspace_id: run.workspace_id.clone(),
            goal: run.goal.clone(),
            status: outcome.status.as_str().to_string(),
            final_output: outcome.final_output.clone(),
            iterations: outcome.iterations,
            tokens_in: outcome.tokens_in,
            tokens_out: outcome.tokens_out,
            cost_usd: outcome.cost_usd,
            error: outcome.error.clone(),
            trace: outcome.trace.clone(),
            started_at: run.started_at.clone(),
            completed_at: Some(utc_now()),
        })
    }

    /// Fetch a persisted Hermes run by id.
    pub async fn get_run(&self, id: &str) -> WireResult<Option<AgentRun>> {
        self.repo.get_agent_run_by_id(id)
    }

    /// The underlying engine (for tools/llm access).
    pub fn engine(&self) -> &AgentEngine {
        &self.engine
    }
}
