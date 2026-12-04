//! Agent versioning & rollback.
//!
//! Version agents like code: every mutation creates an immutable snapshot.
//! Roll back to any previous version atomically (roadmap task #15).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// An immutable agent version snapshot.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentVersion {
    pub id: String,
    pub agent_id: String,
    pub version: u32,
    pub system_prompt: String,
    pub tools: Vec<String>,
    pub model: Option<String>,
    pub config_json: String,
    pub message: String, // commit-style message
    pub created_by: String,
    pub created_at: String,
    pub is_current: bool,
}

/// Agent version manager.
pub struct VersionManager {
    /// agent_id -> ordered versions (oldest first).
    versions: Arc<Mutex<HashMap<String, Vec<AgentVersion>>>>,
}

impl VersionManager {
    pub fn new() -> Self {
        Self {
            versions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Commit a new version for an agent.
    #[allow(clippy::too_many_arguments)]
    pub async fn commit(
        &self,
        agent_id: &str,
        system_prompt: &str,
        tools: Vec<String>,
        model: Option<&str>,
        config_json: &str,
        message: &str,
        created_by: &str,
    ) -> WireResult<AgentVersion> {
        if agent_id.is_empty() {
            return Err(WireError::Validation("agent_id required".into()));
        }
        if system_prompt.is_empty() || system_prompt.len() > 200_000 {
            return Err(WireError::Validation("invalid system_prompt".into()));
        }

        let mut map = self.versions.lock().await;
        let list = map.entry(agent_id.to_string()).or_default();

        // Mark existing current versions as not current.
        for v in list.iter_mut() {
            v.is_current = false;
        }

        let next_version = list.last().map(|v| v.version + 1).unwrap_or(1);
        let version = AgentVersion {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            version: next_version,
            system_prompt: system_prompt.to_string(),
            tools,
            model: model.map(|s| s.to_string()),
            config_json: config_json.to_string(),
            message: message.to_string(),
            created_by: created_by.to_string(),
            created_at: utc_now(),
            is_current: true,
        };
        list.push(version.clone());
        Ok(version)
    }

    /// Get the current version of an agent.
    pub async fn current(&self, agent_id: &str) -> Option<AgentVersion> {
        let map = self.versions.lock().await;
        map.get(agent_id)
            .and_then(|list| list.iter().rev().find(|v| v.is_current).cloned())
    }

    /// Get a specific version.
    pub async fn get(&self, agent_id: &str, version: u32) -> Option<AgentVersion> {
        let map = self.versions.lock().await;
        map.get(agent_id)
            .and_then(|list| list.iter().find(|v| v.version == version).cloned())
    }

    /// List all versions for an agent (newest first).
    pub async fn list(&self, agent_id: &str) -> Vec<AgentVersion> {
        let map = self.versions.lock().await;
        map.get(agent_id)
            .map(|list| list.iter().rev().cloned().collect())
            .unwrap_or_default()
    }

    /// Roll back to a previous version by creating a new commit that copies it.
    pub async fn rollback(
        &self,
        agent_id: &str,
        target_version: u32,
        created_by: &str,
    ) -> WireResult<AgentVersion> {
        let target = self
            .get(agent_id, target_version)
            .await
            .ok_or_else(|| WireError::NotFound(format!("version {} not found", target_version)))?;
        self.commit(
            agent_id,
            &target.system_prompt,
            target.tools.clone(),
            target.model.as_deref(),
            &target.config_json,
            &format!("rollback to v{}", target_version),
            created_by,
        )
        .await
    }

    /// Diff two versions; returns changed field names.
    pub async fn diff(&self, agent_id: &str, from: u32, to: u32) -> WireResult<Vec<String>> {
        let a = self
            .get(agent_id, from)
            .await
            .ok_or_else(|| WireError::NotFound("from version".into()))?;
        let b = self
            .get(agent_id, to)
            .await
            .ok_or_else(|| WireError::NotFound("to version".into()))?;
        let mut changed = Vec::new();
        if a.system_prompt != b.system_prompt {
            changed.push("system_prompt".into());
        }
        if a.tools != b.tools {
            changed.push("tools".into());
        }
        if a.model != b.model {
            changed.push("model".into());
        }
        if a.config_json != b.config_json {
            changed.push("config".into());
        }
        Ok(changed)
    }
}

impl Default for VersionManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn commit_increments_and_rolls_back() {
        let vm = VersionManager::new();
        let v1 = vm
            .commit("a1", "prompt v1", vec![], None, "{}", "init", "u1")
            .await
            .unwrap();
        assert_eq!(v1.version, 1);
        let v2 = vm
            .commit(
                "a1",
                "prompt v2",
                vec!["nmap".into()],
                None,
                "{}",
                "change",
                "u1",
            )
            .await
            .unwrap();
        assert_eq!(v2.version, 2);

        let cur = vm.current("a1").await.unwrap();
        assert_eq!(cur.version, 2);
        assert!(cur.is_current);

        let rb = vm.rollback("a1", 1, "u1").await.unwrap();
        assert_eq!(rb.version, 3);
        assert_eq!(rb.system_prompt, "prompt v1");

        let diff = vm.diff("a1", 1, 2).await.unwrap();
        assert!(diff.contains(&"system_prompt".to_string()));
        assert!(diff.contains(&"tools".to_string()));
    }
}
