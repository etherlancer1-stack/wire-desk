//! Streaming agent execution with real-time trace.
//!
//! Records a live trace of agent reasoning, tool calls, and token usage, and
//! fans it out to subscribers over a broadcast channel for SSE streaming
//! (roadmap task #8).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::{broadcast, Mutex};
use uuid::Uuid;

/// A single trace event in an agent run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TraceEvent {
    pub id: String,
    pub run_id: String,
    pub seq: u64,
    pub event_type: String, // "thought" | "tool_call" | "tool_result" | "token" | "error" | "done"
    pub agent_id: Option<String>,
    pub content: String,
    pub tokens: u64,
    pub cost_usd: f64,
    pub timestamp: String,
}

/// A run trace with its full event history.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunTrace {
    pub run_id: String,
    pub agent_id: String,
    pub status: String, // "running" | "completed" | "failed"
    pub started_at: String,
    pub completed_at: Option<String>,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub events: Vec<TraceEvent>,
}

/// Shared state for a single run's trace.
struct RunState {
    trace: RunTrace,
    sender: broadcast::Sender<TraceEvent>,
}

/// Streaming trace manager.
pub struct TraceManager {
    runs: Arc<Mutex<HashMap<String, RunState>>>,
    buffer: usize,
}

impl TraceManager {
    pub fn new() -> Self {
        let buffer = std::env::var("WIREDESK_TRACE_BUFFER")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(256);
        Self {
            runs: Arc::new(Mutex::new(HashMap::new())),
            buffer,
        }
    }

    /// Start a new run trace.
    pub async fn start(&self, run_id: &str, agent_id: &str) -> WireResult<RunTrace> {
        if run_id.is_empty() || agent_id.is_empty() {
            return Err(WireError::Validation("run_id and agent_id required".into()));
        }
        let (tx, _rx) = broadcast::channel(self.buffer);
        let trace = RunTrace {
            run_id: run_id.to_string(),
            agent_id: agent_id.to_string(),
            status: "running".to_string(),
            started_at: utc_now(),
            completed_at: None,
            total_tokens: 0,
            total_cost_usd: 0.0,
            events: Vec::new(),
        };
        self.runs.lock().await.insert(
            run_id.to_string(),
            RunState {
                trace: trace.clone(),
                sender: tx,
            },
        );
        Ok(trace)
    }

    /// Append an event to a run and broadcast it.
    pub async fn push(
        &self,
        run_id: &str,
        event_type: &str,
        agent_id: Option<&str>,
        content: &str,
        tokens: u64,
        cost_usd: f64,
    ) -> WireResult<TraceEvent> {
        let mut runs = self.runs.lock().await;
        let state = runs
            .get_mut(run_id)
            .ok_or_else(|| WireError::NotFound("run not found".into()))?;

        let seq = state.trace.events.len() as u64 + 1;
        let event = TraceEvent {
            id: Uuid::new_v4().to_string(),
            run_id: run_id.to_string(),
            seq,
            event_type: event_type.to_string(),
            agent_id: agent_id.map(String::from),
            content: content.to_string(),
            tokens,
            cost_usd,
            timestamp: utc_now(),
        };

        state.trace.events.push(event.clone());
        state.trace.total_tokens += tokens;
        state.trace.total_cost_usd += cost_usd;
        if event_type == "done" {
            state.trace.status = "completed".to_string();
            state.trace.completed_at = Some(utc_now());
        } else if event_type == "error" {
            state.trace.status = "failed".to_string();
            state.trace.completed_at = Some(utc_now());
        }

        let _ = state.sender.send(event.clone());
        Ok(event)
    }

    /// Subscribe to a run's live event stream.
    pub async fn subscribe(&self, run_id: &str) -> WireResult<broadcast::Receiver<TraceEvent>> {
        let runs = self.runs.lock().await;
        let state = runs
            .get(run_id)
            .ok_or_else(|| WireError::NotFound("run not found".into()))?;
        Ok(state.sender.subscribe())
    }

    /// Get the full trace snapshot.
    pub async fn get(&self, run_id: &str) -> Option<RunTrace> {
        self.runs.lock().await.get(run_id).map(|s| s.trace.clone())
    }

    /// List all runs.
    pub async fn list(&self) -> Vec<RunTrace> {
        self.runs
            .lock()
            .await
            .values()
            .map(|s| s.trace.clone())
            .collect()
    }
}

impl Default for TraceManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn trace_accumulates_and_completes() {
        let tm = TraceManager::new();
        tm.start("run1", "a1").await.unwrap();
        tm.push("run1", "thought", Some("a1"), "thinking", 10, 0.001)
            .await
            .unwrap();
        tm.push("run1", "tool_call", Some("a1"), "nmap", 5, 0.0)
            .await
            .unwrap();
        tm.push("run1", "done", Some("a1"), "finished", 20, 0.002)
            .await
            .unwrap();

        let trace = tm.get("run1").await.unwrap();
        assert_eq!(trace.events.len(), 3);
        assert_eq!(trace.status, "completed");
        assert_eq!(trace.total_tokens, 35);
        assert!(trace.completed_at.is_some());
    }

    #[tokio::test]
    async fn subscribe_receives_events() {
        let tm = TraceManager::new();
        tm.start("run1", "a1").await.unwrap();
        let mut rx = tm.subscribe("run1").await.unwrap();
        tm.push("run1", "token", Some("a1"), "tok", 1, 0.0)
            .await
            .unwrap();
        let ev = rx.recv().await.unwrap();
        assert_eq!(ev.event_type, "token");
    }
}
