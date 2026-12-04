//! Human-in-the-loop approval workflows.
//!
//! Agents pause for human approval on sensitive actions (deploy, delete, pay).
//! Approval requests carry a risk score, timeout, and full audit trail
//! (roadmap task #10).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Risk level of a gated action.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RiskLevel {
    Low,
    Medium,
    High,
    Critical,
}

impl RiskLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            RiskLevel::Low => "low",
            RiskLevel::Medium => "medium",
            RiskLevel::High => "high",
            RiskLevel::Critical => "critical",
        }
    }

    /// Default timeout in seconds based on risk.
    pub fn default_timeout_secs(&self) -> i64 {
        match self {
            RiskLevel::Low => 3600,     // 1h
            RiskLevel::Medium => 1800,  // 30m
            RiskLevel::High => 900,     // 15m
            RiskLevel::Critical => 600, // 10m
        }
    }
}

/// Status of an approval request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ApprovalStatus {
    Pending,
    Approved,
    Rejected,
    Expired,
}

/// A pending or resolved approval request.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApprovalRequest {
    pub id: String,
    pub tenant_id: String,
    pub agent_id: String,
    pub run_id: Option<String>,
    pub action: String, // e.g. "deploy", "delete_repo", "process_payment"
    pub description: String,
    pub risk: RiskLevel,
    pub params: HashMap<String, String>,
    pub status: ApprovalStatus,
    pub requested_by: String, // agent or user id
    pub reviewed_by: Option<String>,
    pub review_note: Option<String>,
    pub created_at: String,
    pub expires_at: String,
    pub resolved_at: Option<String>,
}

/// Approval workflow manager.
pub struct ApprovalManager {
    requests: Arc<Mutex<HashMap<String, ApprovalRequest>>>,
    /// Require approval for actions at or above this risk.
    min_risk: RiskLevel,
}

impl ApprovalManager {
    pub fn new() -> Self {
        let min_risk = match std::env::var("WIREDESK_APPROVAL_MIN_RISK")
            .unwrap_or_else(|_| "high".to_string())
            .to_lowercase()
            .as_str()
        {
            "low" => RiskLevel::Low,
            "medium" => RiskLevel::Medium,
            "critical" => RiskLevel::Critical,
            _ => RiskLevel::High,
        };
        Self {
            requests: Arc::new(Mutex::new(HashMap::new())),
            min_risk,
        }
    }

    /// Whether an action requires approval based on its risk.
    pub fn requires_approval(&self, risk: RiskLevel) -> bool {
        risk_rank(risk) >= risk_rank(self.min_risk)
    }

    /// Create an approval request.
    #[allow(clippy::too_many_arguments)]
    pub async fn request(
        &self,
        tenant_id: &str,
        agent_id: &str,
        run_id: Option<&str>,
        action: &str,
        description: &str,
        risk: RiskLevel,
        params: HashMap<String, String>,
        requested_by: &str,
    ) -> WireResult<ApprovalRequest> {
        if tenant_id.is_empty() || agent_id.is_empty() {
            return Err(WireError::Validation(
                "tenant_id and agent_id required".into(),
            ));
        }
        if action.is_empty() || action.len() > 100 {
            return Err(WireError::Validation("invalid action".into()));
        }

        let timeout = risk.default_timeout_secs();
        let now = chrono::Utc::now();
        let expires = (now + chrono::Duration::seconds(timeout)).to_rfc3339();

        let req = ApprovalRequest {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            agent_id: agent_id.to_string(),
            run_id: run_id.map(String::from),
            action: action.to_string(),
            description: description.to_string(),
            risk,
            params,
            status: ApprovalStatus::Pending,
            requested_by: requested_by.to_string(),
            reviewed_by: None,
            review_note: None,
            created_at: utc_now(),
            expires_at: expires,
            resolved_at: None,
        };
        self.requests
            .lock()
            .await
            .insert(req.id.clone(), req.clone());
        Ok(req)
    }

    /// Approve or reject a request.
    pub async fn resolve(
        &self,
        id: &str,
        approve: bool,
        reviewer: &str,
        note: Option<&str>,
    ) -> WireResult<ApprovalRequest> {
        let mut requests = self.requests.lock().await;
        let req = requests
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("approval request not found".into()))?;

        if req.status != ApprovalStatus::Pending {
            return Err(WireError::Validation("request already resolved".into()));
        }
        // Expire if past deadline.
        if req.expires_at < utc_now() {
            req.status = ApprovalStatus::Expired;
            req.resolved_at = Some(utc_now());
            return Ok(req.clone());
        }

        req.status = if approve {
            ApprovalStatus::Approved
        } else {
            ApprovalStatus::Rejected
        };
        req.reviewed_by = Some(reviewer.to_string());
        req.review_note = note.map(String::from);
        req.resolved_at = Some(utc_now());
        Ok(req.clone())
    }

    /// Get a request.
    pub async fn get(&self, id: &str) -> Option<ApprovalRequest> {
        self.requests.lock().await.get(id).cloned()
    }

    /// List pending requests for a tenant.
    pub async fn pending(&self, tenant_id: &str) -> Vec<ApprovalRequest> {
        self.requests
            .lock()
            .await
            .values()
            .filter(|r| r.tenant_id == tenant_id && r.status == ApprovalStatus::Pending)
            .cloned()
            .collect()
    }

    /// List all requests for a tenant.
    pub async fn list(&self, tenant_id: &str, limit: usize) -> Vec<ApprovalRequest> {
        let mut items: Vec<ApprovalRequest> = self
            .requests
            .lock()
            .await
            .values()
            .filter(|r| r.tenant_id == tenant_id)
            .cloned()
            .collect();
        items.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        items.truncate(limit.clamp(1, 500));
        items
    }
}

impl Default for ApprovalManager {
    fn default() -> Self {
        Self::new()
    }
}

fn risk_rank(r: RiskLevel) -> u8 {
    match r {
        RiskLevel::Low => 0,
        RiskLevel::Medium => 1,
        RiskLevel::High => 2,
        RiskLevel::Critical => 3,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn approve_flow() {
        let m = ApprovalManager::new();
        let req = m
            .request(
                "t1",
                "a1",
                None,
                "deploy",
                "Deploy to prod",
                RiskLevel::High,
                HashMap::new(),
                "agent",
            )
            .await
            .unwrap();
        assert_eq!(req.status, ApprovalStatus::Pending);
        let resolved = m
            .resolve(&req.id, true, "alice", Some("lgtm"))
            .await
            .unwrap();
        assert_eq!(resolved.status, ApprovalStatus::Approved);
        assert_eq!(resolved.reviewed_by.as_deref(), Some("alice"));
    }

    #[tokio::test]
    async fn double_resolve_rejected() {
        let m = ApprovalManager::new();
        let req = m
            .request(
                "t1",
                "a1",
                None,
                "pay",
                "Pay",
                RiskLevel::Critical,
                HashMap::new(),
                "agent",
            )
            .await
            .unwrap();
        m.resolve(&req.id, false, "bob", None).await.unwrap();
        assert!(m.resolve(&req.id, true, "bob", None).await.is_err());
    }

    #[test]
    fn risk_gating() {
        let m = ApprovalManager::new();
        assert!(m.requires_approval(RiskLevel::Critical));
        assert!(!m.requires_approval(RiskLevel::Low));
    }
}
