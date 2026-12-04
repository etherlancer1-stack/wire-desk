//! Developer mode: one-click agent deployment, local dev mode, analytics SDK,
//! and collaborative agent editing.
//!
//! Reduces time-to-value and drives developer adoption
//! (roadmap tasks #63, #65, #68, #73).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// One-Click Agent Deployment (task #63)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Deployment {
    pub id: String,
    pub agent_id: String,
    pub template_id: Option<String>,
    pub environment: String, // "dev" | "staging" | "production"
    pub status: String,      // "deploying" | "live" | "failed"
    pub endpoint_url: Option<String>,
    pub deployed_by: String,
    pub created_at: String,
}

pub struct DeploymentManager {
    deployments: Arc<Mutex<HashMap<String, Deployment>>>,
}

impl DeploymentManager {
    pub fn new() -> Self {
        Self {
            deployments: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// One-click deploy an agent (from a template or existing agent).
    pub async fn deploy(
        &self,
        agent_id: &str,
        template_id: Option<&str>,
        environment: &str,
        deployed_by: &str,
    ) -> WireResult<Deployment> {
        if agent_id.is_empty() {
            return Err(WireError::Validation("agent_id required".into()));
        }
        if !matches!(environment, "dev" | "staging" | "production") {
            return Err(WireError::Validation(
                "environment must be dev|staging|production".into(),
            ));
        }
        let d = Deployment {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            template_id: template_id.map(String::from),
            environment: environment.to_string(),
            status: "deploying".to_string(),
            endpoint_url: None,
            deployed_by: deployed_by.to_string(),
            created_at: utc_now(),
        };
        self.deployments
            .lock()
            .await
            .insert(d.id.clone(), d.clone());
        Ok(d)
    }

    pub async fn mark_live(&self, id: &str, endpoint: &str) -> WireResult<Deployment> {
        let mut d = self.deployments.lock().await;
        let dep = d
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("deployment not found".into()))?;
        dep.status = "live".to_string();
        dep.endpoint_url = Some(endpoint.to_string());
        Ok(dep.clone())
    }

    pub async fn get(&self, id: &str) -> Option<Deployment> {
        self.deployments.lock().await.get(id).cloned()
    }

    pub async fn list(&self, environment: Option<&str>) -> Vec<Deployment> {
        self.deployments
            .lock()
            .await
            .values()
            .filter(|d| environment.map(|e| d.environment == e).unwrap_or(true))
            .cloned()
            .collect()
    }
}

impl Default for DeploymentManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Local Dev Mode (task #65)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DevSession {
    pub id: String,
    pub agent_id: String,
    pub hot_reload: bool,
    pub mock_provider: bool,
    pub watch_paths: Vec<String>,
    pub status: String, // "running" | "stopped"
    pub created_at: String,
}

pub struct LocalDev {
    sessions: Arc<Mutex<HashMap<String, DevSession>>>,
}

impl LocalDev {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn start(
        &self,
        agent_id: &str,
        hot_reload: bool,
        mock_provider: bool,
    ) -> WireResult<DevSession> {
        if agent_id.is_empty() {
            return Err(WireError::Validation("agent_id required".into()));
        }
        let s = DevSession {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            hot_reload,
            mock_provider,
            watch_paths: vec!["./src".into()],
            status: "running".to_string(),
            created_at: utc_now(),
        };
        self.sessions.lock().await.insert(s.id.clone(), s.clone());
        Ok(s)
    }

    pub async fn stop(&self, id: &str) -> bool {
        if let Some(s) = self.sessions.lock().await.get_mut(id) {
            s.status = "stopped".to_string();
            true
        } else {
            false
        }
    }

    pub async fn list(&self) -> Vec<DevSession> {
        self.sessions.lock().await.values().cloned().collect()
    }
}

impl Default for LocalDev {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Agent Analytics SDK (task #68)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalyticsEvent {
    pub id: String,
    pub agent_id: String,
    pub event_type: String, // "run" | "error" | "tool_call" | "user_action"
    pub properties: HashMap<String, String>,
    pub tokens: u64,
    pub cost_usd: f64,
    pub latency_ms: u64,
    pub timestamp: String,
}

pub struct Analytics {
    events: Arc<Mutex<Vec<AnalyticsEvent>>>,
}

impl Analytics {
    pub fn new() -> Self {
        Self {
            events: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub async fn track(
        &self,
        agent_id: &str,
        event_type: &str,
        properties: HashMap<String, String>,
        tokens: u64,
        cost: f64,
        latency: u64,
    ) -> WireResult<AnalyticsEvent> {
        if agent_id.is_empty() || event_type.is_empty() {
            return Err(WireError::Validation(
                "agent_id and event_type required".into(),
            ));
        }
        let e = AnalyticsEvent {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            event_type: event_type.to_string(),
            properties,
            tokens,
            cost_usd: cost,
            latency_ms: latency,
            timestamp: utc_now(),
        };
        self.events.lock().await.push(e.clone());
        Ok(e)
    }

    pub async fn summary(&self, agent_id: &str) -> AnalyticsSummary {
        let events = self.events.lock().await;
        let list: Vec<&AnalyticsEvent> = events.iter().filter(|e| e.agent_id == agent_id).collect();
        let total = list.len() as u64;
        let errors = list.iter().filter(|e| e.event_type == "error").count() as u64;
        let tokens: u64 = list.iter().map(|e| e.tokens).sum();
        let cost: f64 = list.iter().map(|e| e.cost_usd).sum();
        let avg_latency = list
            .iter()
            .map(|e| e.latency_ms)
            .sum::<u64>()
            .checked_div(total)
            .unwrap_or(0);
        AnalyticsSummary {
            total_events: total,
            error_count: errors,
            error_rate: if total > 0 {
                errors as f32 / total as f32
            } else {
                0.0
            },
            total_tokens: tokens,
            total_cost_usd: cost,
            avg_latency_ms: avg_latency,
        }
    }

    pub async fn events(&self, agent_id: &str, limit: usize) -> Vec<AnalyticsEvent> {
        let mut list: Vec<AnalyticsEvent> = self
            .events
            .lock()
            .await
            .iter()
            .filter(|e| e.agent_id == agent_id)
            .cloned()
            .collect();
        list.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
        list.truncate(limit.clamp(1, 1000));
        list
    }
}

impl Default for Analytics {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AnalyticsSummary {
    pub total_events: u64,
    pub error_count: u64,
    pub error_rate: f32,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub avg_latency_ms: u64,
}

// ============================================================
// Collaborative Agent Editing (task #73)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditorSession {
    pub id: String,
    pub agent_id: String,
    pub participants: Vec<String>,
    pub version: u64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditOperation {
    pub id: String,
    pub session_id: String,
    pub author: String,
    pub op_type: String, // "insert" | "delete" | "replace"
    pub position: usize,
    pub content: String,
    pub timestamp: String,
}

pub struct CollabEditor {
    sessions: Arc<Mutex<HashMap<String, EditorSession>>>,
    ops: Arc<Mutex<Vec<EditOperation>>>,
}

impl CollabEditor {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            ops: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub async fn open(&self, agent_id: &str, user_id: &str) -> WireResult<EditorSession> {
        if agent_id.is_empty() || user_id.is_empty() {
            return Err(WireError::Validation(
                "agent_id and user_id required".into(),
            ));
        }
        let s = EditorSession {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            participants: vec![user_id.to_string()],
            version: 1,
            created_at: utc_now(),
            updated_at: utc_now(),
        };
        self.sessions.lock().await.insert(s.id.clone(), s.clone());
        Ok(s)
    }

    pub async fn join(&self, session_id: &str, user_id: &str) -> WireResult<EditorSession> {
        let mut sessions = self.sessions.lock().await;
        let s = sessions
            .get_mut(session_id)
            .ok_or_else(|| WireError::NotFound("session not found".into()))?;
        if !s.participants.iter().any(|p| p == user_id) {
            s.participants.push(user_id.to_string());
        }
        s.updated_at = utc_now();
        Ok(s.clone())
    }

    pub async fn apply(
        &self,
        session_id: &str,
        author: &str,
        op_type: &str,
        position: usize,
        content: &str,
    ) -> WireResult<EditOperation> {
        let mut sessions = self.sessions.lock().await;
        let s = sessions
            .get_mut(session_id)
            .ok_or_else(|| WireError::NotFound("session not found".into()))?;
        if !s.participants.iter().any(|p| p == author) {
            return Err(WireError::Forbidden("not a session participant".into()));
        }
        s.version += 1;
        s.updated_at = utc_now();
        let op = EditOperation {
            id: Uuid::new_v4().to_string(),
            session_id: session_id.to_string(),
            author: author.to_string(),
            op_type: op_type.to_string(),
            position,
            content: content.to_string(),
            timestamp: utc_now(),
        };
        drop(sessions);
        self.ops.lock().await.push(op.clone());
        Ok(op)
    }

    pub async fn get(&self, id: &str) -> Option<EditorSession> {
        self.sessions.lock().await.get(id).cloned()
    }

    pub async fn ops(&self, session_id: &str) -> Vec<EditOperation> {
        self.ops
            .lock()
            .await
            .iter()
            .filter(|o| o.session_id == session_id)
            .cloned()
            .collect()
    }
}

impl Default for CollabEditor {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn deploy_flow() {
        let m = DeploymentManager::new();
        let d = m
            .deploy("a1", Some("tpl"), "production", "alice")
            .await
            .unwrap();
        assert_eq!(d.status, "deploying");
        let live = m.mark_live(&d.id, "https://x.wire-desk.io").await.unwrap();
        assert_eq!(live.status, "live");
    }

    #[tokio::test]
    async fn analytics_summary() {
        let a = Analytics::new();
        a.track("a1", "run", HashMap::new(), 100, 0.01, 200)
            .await
            .unwrap();
        a.track("a1", "error", HashMap::new(), 0, 0.0, 0)
            .await
            .unwrap();
        let s = a.summary("a1").await;
        assert_eq!(s.total_events, 2);
        assert_eq!(s.error_count, 1);
        assert!((s.error_rate - 0.5).abs() < 1e-6);
    }

    #[tokio::test]
    async fn collab_editing() {
        let e = CollabEditor::new();
        let s = e.open("a1", "alice").await.unwrap();
        e.join(&s.id, "bob").await.unwrap();
        let op = e.apply(&s.id, "bob", "insert", 0, "hello").await.unwrap();
        assert_eq!(op.author, "bob");
        let s2 = e.get(&s.id).await.unwrap();
        assert_eq!(s2.version, 2);
        assert_eq!(s2.participants.len(), 2);
    }
}
