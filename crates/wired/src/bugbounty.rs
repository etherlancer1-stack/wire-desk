//! Bug bounty program management.
//!
//! A public/private bug bounty program with submissions, triage, severity
//! classification, and payout tracking. A strong security-trust signal
//! (roadmap task #100).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum BountySeverity {
    Low,
    Medium,
    High,
    Critical,
}

impl BountySeverity {
    pub fn as_str(&self) -> &'static str {
        match self {
            BountySeverity::Low => "low",
            BountySeverity::Medium => "medium",
            BountySeverity::High => "high",
            BountySeverity::Critical => "critical",
        }
    }

    /// Default payout for a severity.
    pub fn default_payout_usd(&self) -> f64 {
        match self {
            BountySeverity::Low => 100.0,
            BountySeverity::Medium => 500.0,
            BountySeverity::High => 2_000.0,
            BountySeverity::Critical => 5_000.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BountySubmission {
    pub id: String,
    pub program_id: String,
    pub researcher: String,
    pub title: String,
    pub description: String,
    pub severity: BountySeverity,
    pub status: String, // "new" | "triaged" | "accepted" | "paid" | "rejected" | "duplicate"
    pub payout_usd: f64,
    pub cve: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BountyProgram {
    pub id: String,
    pub name: String,
    pub is_public: bool,
    pub scope: Vec<String>,
    pub max_payout_usd: f64,
    pub platform: String, // "hackerone" | "intigriti" | "self"
    pub is_active: bool,
    pub created_at: String,
}

pub struct BountyManager {
    programs: Arc<Mutex<HashMap<String, BountyProgram>>>,
    submissions: Arc<Mutex<Vec<BountySubmission>>>,
}

impl BountyManager {
    pub fn new() -> Self {
        Self {
            programs: Arc::new(Mutex::new(HashMap::new())),
            submissions: Arc::new(Mutex::new(Vec::new())),
        }
    }

    pub async fn create_program(
        &self,
        name: &str,
        is_public: bool,
        scope: Vec<String>,
        max_payout: f64,
        platform: &str,
    ) -> WireResult<BountyProgram> {
        if name.is_empty() {
            return Err(WireError::Validation("name required".into()));
        }
        let p = BountyProgram {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            is_public,
            scope,
            max_payout_usd: max_payout.max(0.0),
            platform: platform.to_string(),
            is_active: true,
            created_at: utc_now(),
        };
        self.programs.lock().await.insert(p.id.clone(), p.clone());
        Ok(p)
    }

    pub async fn submit(
        &self,
        program_id: &str,
        researcher: &str,
        title: &str,
        description: &str,
        severity: BountySeverity,
    ) -> WireResult<BountySubmission> {
        if !self.programs.lock().await.contains_key(program_id) {
            return Err(WireError::NotFound("program not found".into()));
        }
        if researcher.is_empty() || title.is_empty() {
            return Err(WireError::Validation(
                "researcher and title required".into(),
            ));
        }
        let s = BountySubmission {
            id: Uuid::new_v4().to_string(),
            program_id: program_id.to_string(),
            researcher: researcher.to_string(),
            title: title.to_string(),
            description: description.to_string(),
            severity,
            status: "new".to_string(),
            payout_usd: 0.0,
            cve: None,
            created_at: utc_now(),
            updated_at: utc_now(),
        };
        self.submissions.lock().await.push(s.clone());
        Ok(s)
    }

    pub async fn triage(
        &self,
        id: &str,
        status: &str,
        cve: Option<&str>,
    ) -> WireResult<BountySubmission> {
        let mut subs = self.submissions.lock().await;
        let s = subs
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| WireError::NotFound("submission not found".into()))?;
        s.status = status.to_string();
        s.updated_at = utc_now();
        if let Some(c) = cve {
            s.cve = Some(c.to_string());
        }
        let _result = s.clone();
        drop(subs);
        // Auto-set payout when accepted.
        if status == "accepted" {
            if let Some(s) = self
                .submissions
                .lock()
                .await
                .iter_mut()
                .find(|s| s.id == id)
            {
                s.payout_usd = s.severity.default_payout_usd();
            }
        }
        self.submissions
            .lock()
            .await
            .iter()
            .find(|s| s.id == id)
            .cloned()
            .ok_or_else(|| WireError::NotFound("submission not found".into()))
    }

    pub async fn pay(&self, id: &str, amount_usd: f64) -> WireResult<BountySubmission> {
        let mut subs = self.submissions.lock().await;
        let s = subs
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| WireError::NotFound("submission not found".into()))?;
        s.payout_usd = amount_usd;
        s.status = "paid".to_string();
        s.updated_at = utc_now();
        Ok(s.clone())
    }

    pub async fn program(&self, id: &str) -> Option<BountyProgram> {
        self.programs.lock().await.get(id).cloned()
    }

    pub async fn programs(&self) -> Vec<BountyProgram> {
        self.programs.lock().await.values().cloned().collect()
    }

    pub async fn submissions(&self, program_id: &str) -> Vec<BountySubmission> {
        self.submissions
            .lock()
            .await
            .iter()
            .filter(|s| s.program_id == program_id)
            .cloned()
            .collect()
    }

    /// Total paid out across all programs.
    pub async fn total_paid(&self) -> f64 {
        self.submissions
            .lock()
            .await
            .iter()
            .map(|s| s.payout_usd)
            .sum()
    }
}

impl Default for BountyManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn bounty_lifecycle() {
        let m = BountyManager::new();
        let p = m
            .create_program(
                "Public",
                true,
                vec!["*.wire-desk.io".into()],
                10_000.0,
                "hackerone",
            )
            .await
            .unwrap();
        let s = m
            .submit(&p.id, "alice", "XSS", "Found XSS", BountySeverity::High)
            .await
            .unwrap();
        assert_eq!(s.status, "new");
        let triaged = m
            .triage(&s.id, "accepted", Some("CVE-2024-9999"))
            .await
            .unwrap();
        assert_eq!(triaged.payout_usd, 2_000.0);
        let paid = m.pay(&s.id, 2_500.0).await.unwrap();
        assert_eq!(paid.status, "paid");
        assert_eq!(m.total_paid().await, 2_500.0);
    }

    #[tokio::test]
    async fn submit_unknown_program() {
        let m = BountyManager::new();
        assert!(m
            .submit("nope", "a", "t", "d", BountySeverity::Low)
            .await
            .is_err());
    }
}
