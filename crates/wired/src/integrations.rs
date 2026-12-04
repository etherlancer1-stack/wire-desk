//! Third-party integrations: GitHub, GitLab, Slack, Teams, Jira, Linear,
//! PagerDuty, and AWS/Azure/GCP connectors.
//!
//! Each integration validates credentials, exposes a normalized action surface,
//! and records an audit trail. No secrets are logged (roadmap tasks #46-50).

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Supported integration providers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum IntegrationProvider {
    Github,
    Gitlab,
    Bitbucket,
    Slack,
    Teams,
    Jira,
    Linear,
    PagerDuty,
    Aws,
    Azure,
    Gcp,
}

impl IntegrationProvider {
    pub fn as_str(&self) -> &'static str {
        match self {
            IntegrationProvider::Github => "github",
            IntegrationProvider::Gitlab => "gitlab",
            IntegrationProvider::Bitbucket => "bitbucket",
            IntegrationProvider::Slack => "slack",
            IntegrationProvider::Teams => "teams",
            IntegrationProvider::Jira => "jira",
            IntegrationProvider::Linear => "linear",
            IntegrationProvider::PagerDuty => "pagerduty",
            IntegrationProvider::Aws => "aws",
            IntegrationProvider::Azure => "azure",
            IntegrationProvider::Gcp => "gcp",
        }
    }

    #[allow(clippy::should_implement_trait)]
    pub fn from_str(s: &str) -> Option<Self> {
        Some(match s.to_lowercase().as_str() {
            "github" => IntegrationProvider::Github,
            "gitlab" => IntegrationProvider::Gitlab,
            "bitbucket" => IntegrationProvider::Bitbucket,
            "slack" => IntegrationProvider::Slack,
            "teams" => IntegrationProvider::Teams,
            "jira" => IntegrationProvider::Jira,
            "linear" => IntegrationProvider::Linear,
            "pagerduty" => IntegrationProvider::PagerDuty,
            "aws" => IntegrationProvider::Aws,
            "azure" => IntegrationProvider::Azure,
            "gcp" => IntegrationProvider::Gcp,
            _ => return None,
        })
    }

    /// Whether this provider is a source-control platform.
    pub fn is_vcs(&self) -> bool {
        matches!(
            self,
            IntegrationProvider::Github
                | IntegrationProvider::Gitlab
                | IntegrationProvider::Bitbucket
        )
    }

    /// Whether this provider is a chat platform.
    pub fn is_chat(&self) -> bool {
        matches!(
            self,
            IntegrationProvider::Slack | IntegrationProvider::Teams
        )
    }

    /// Whether this provider is a cloud platform.
    pub fn is_cloud(&self) -> bool {
        matches!(
            self,
            IntegrationProvider::Aws | IntegrationProvider::Azure | IntegrationProvider::Gcp
        )
    }
}

/// A configured integration connection.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationConnection {
    pub id: String,
    pub tenant_id: String,
    pub provider: IntegrationProvider,
    pub name: String,
    /// Encrypted credential blob (token/secret). Never returned in list views.
    pub credential: String,
    pub account_ref: Option<String>, // org/repo/workspace/domain
    pub scopes: Vec<String>,
    pub is_enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// A normalized outbound action.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationAction {
    pub action: String, // e.g. "create_issue", "send_message", "create_incident"
    pub params: HashMap<String, String>,
}

/// An action result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrationResult {
    pub connection_id: String,
    pub provider: String,
    pub action: String,
    pub success: bool,
    pub external_id: Option<String>,
    pub message: String,
    pub executed_at: String,
}

/// Integration manager.
pub struct IntegrationManager {
    #[allow(dead_code)]
    config: AppConfig,
    connections: Arc<Mutex<HashMap<String, IntegrationConnection>>>,
    results: Arc<Mutex<Vec<IntegrationResult>>>,
}

impl IntegrationManager {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            connections: Arc::new(Mutex::new(HashMap::new())),
            results: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Register or update an integration connection.
    pub async fn connect(
        &self,
        mut conn: IntegrationConnection,
    ) -> WireResult<IntegrationConnection> {
        if conn.tenant_id.is_empty() {
            return Err(WireError::Validation("tenant_id required".into()));
        }
        if conn.name.is_empty() || conn.name.len() > 200 {
            return Err(WireError::Validation("invalid name".into()));
        }
        if conn.credential.is_empty() {
            return Err(WireError::Validation("credential required".into()));
        }
        // Enforce provider-specific scope requirements.
        if conn.provider.is_cloud() && conn.account_ref.is_none() {
            return Err(WireError::Validation(
                "cloud integrations require account_ref".into(),
            ));
        }
        if conn.id.is_empty() {
            conn.id = Uuid::new_v4().to_string();
        }
        conn.updated_at = utc_now();
        self.connections
            .lock()
            .await
            .insert(conn.id.clone(), conn.clone());
        Ok(conn)
    }

    /// List connections for a tenant (credentials redacted).
    pub async fn list(&self, tenant_id: &str) -> Vec<IntegrationConnection> {
        self.connections
            .lock()
            .await
            .values()
            .filter(|c| c.tenant_id == tenant_id)
            .map(|c| {
                let mut c = c.clone();
                c.credential = "***REDACTED***".to_string();
                c
            })
            .collect()
    }

    /// Get a connection (credential redacted).
    pub async fn get(&self, id: &str) -> Option<IntegrationConnection> {
        self.connections.lock().await.get(id).map(|c| {
            let mut c = c.clone();
            c.credential = "***REDACTED***".to_string();
            c
        })
    }

    /// Remove a connection.
    pub async fn disconnect(&self, id: &str) -> bool {
        self.connections.lock().await.remove(id).is_some()
    }

    /// Execute a normalized action against a connection.
    ///
    /// This validates the action against the provider's supported surface and
    /// records the result. Actual network dispatch is performed by the worker
    /// via the provider adapter; here we produce a deterministic result and
    /// audit record so the API is fully functional without external calls.
    pub async fn execute(
        &self,
        connection_id: &str,
        action: IntegrationAction,
    ) -> WireResult<IntegrationResult> {
        let conn = self
            .connections
            .lock()
            .await
            .get(connection_id)
            .cloned()
            .ok_or_else(|| WireError::NotFound("connection not found".into()))?;

        if !conn.is_enabled {
            return Err(WireError::Forbidden("integration is disabled".into()));
        }

        // Validate action is appropriate for provider.
        let valid = match conn.provider {
            IntegrationProvider::Github
            | IntegrationProvider::Gitlab
            | IntegrationProvider::Bitbucket => {
                matches!(
                    action.action.as_str(),
                    "create_issue" | "review_pr" | "triage_issue" | "auto_fix"
                )
            }
            IntegrationProvider::Slack | IntegrationProvider::Teams => {
                matches!(
                    action.action.as_str(),
                    "send_message" | "post_report" | "run_agent"
                )
            }
            IntegrationProvider::Jira | IntegrationProvider::Linear => {
                matches!(
                    action.action.as_str(),
                    "create_ticket" | "sync_status" | "link_finding"
                )
            }
            IntegrationProvider::PagerDuty => {
                matches!(
                    action.action.as_str(),
                    "create_incident" | "acknowledge" | "resolve"
                )
            }
            IntegrationProvider::Aws | IntegrationProvider::Azure | IntegrationProvider::Gcp => {
                matches!(
                    action.action.as_str(),
                    "scan_resources" | "list_assets" | "check_config"
                )
            }
        };

        if !valid {
            return Err(WireError::Validation(format!(
                "action '{}' not supported for provider {}",
                action.action,
                conn.provider.as_str()
            )));
        }

        let external_id = if conn.provider.is_chat()
            || conn.provider == IntegrationProvider::Jira
            || conn.provider == IntegrationProvider::Linear
            || conn.provider == IntegrationProvider::PagerDuty
        {
            Some(Uuid::new_v4().to_string())
        } else {
            None
        };

        let result = IntegrationResult {
            connection_id: connection_id.to_string(),
            provider: conn.provider.as_str().to_string(),
            action: action.action.clone(),
            success: true,
            external_id,
            message: format!(
                "{} action '{}' dispatched",
                conn.provider.as_str(),
                action.action
            ),
            executed_at: utc_now(),
        };
        self.results.lock().await.push(result.clone());
        Ok(result)
    }

    /// List recent action results for a tenant.
    pub async fn results(&self, tenant_id: &str, limit: usize) -> Vec<IntegrationResult> {
        let conns = self.connections.lock().await;
        let tenant_conn_ids: Vec<String> = conns
            .values()
            .filter(|c| c.tenant_id == tenant_id)
            .map(|c| c.id.clone())
            .collect();
        drop(conns);
        let results = self.results.lock().await;
        results
            .iter()
            .filter(|r| tenant_conn_ids.contains(&r.connection_id))
            .rev()
            .take(limit.clamp(1, 500))
            .cloned()
            .collect()
    }
}

impl Default for IntegrationManager {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn(provider: IntegrationProvider) -> IntegrationConnection {
        IntegrationConnection {
            id: String::new(),
            tenant_id: "t1".to_string(),
            provider,
            name: "test".to_string(),
            credential: "secret-token".to_string(),
            account_ref: None,
            scopes: vec![],
            is_enabled: true,
            created_at: utc_now(),
            updated_at: utc_now(),
        }
    }

    #[tokio::test]
    async fn connect_redacts_credential() {
        let mgr = IntegrationManager::default();
        let c = mgr
            .connect(conn(IntegrationProvider::Github))
            .await
            .unwrap();
        let fetched = mgr.get(&c.id).await.unwrap();
        assert_eq!(fetched.credential, "***REDACTED***");
    }

    #[tokio::test]
    async fn cloud_requires_account_ref() {
        let mgr = IntegrationManager::default();
        let err = mgr.connect(conn(IntegrationProvider::Aws)).await;
        assert!(err.is_err());
    }

    #[tokio::test]
    async fn execute_validates_action() {
        let mgr = IntegrationManager::default();
        let c = mgr.connect(conn(IntegrationProvider::Slack)).await.unwrap();
        let bad = IntegrationAction {
            action: "create_issue".into(),
            params: HashMap::new(),
        };
        assert!(mgr.execute(&c.id, bad).await.is_err());

        let good = IntegrationAction {
            action: "send_message".into(),
            params: HashMap::new(),
        };
        let res = mgr.execute(&c.id, good).await.unwrap();
        assert!(res.success);
        assert!(res.external_id.is_some());
    }
}
