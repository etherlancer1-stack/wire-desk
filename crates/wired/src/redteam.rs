//! AI red team exercises, DDoS/WAF testing, and social engineering simulation.
//!
//! - Red team: autonomous kill-chain agents against customer infra.
//! - DDoS/WAF: controlled attack traffic to validate WAF rules.
//! - Social engineering: AI-generated phishing campaigns with analytics.
//! (roadmap tasks #22, #28, #29)
#![allow(clippy::doc_lazy_continuation)]

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// AI Red Team Exercises (task #22)
// ============================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum KillChainPhase {
    Recon,
    Weaponize,
    Deliver,
    Exploit,
    Persist,
    Exfiltrate,
    Report,
}

impl KillChainPhase {
    pub fn as_str(&self) -> &'static str {
        match self {
            KillChainPhase::Recon => "recon",
            KillChainPhase::Weaponize => "weaponize",
            KillChainPhase::Deliver => "deliver",
            KillChainPhase::Exploit => "exploit",
            KillChainPhase::Persist => "persist",
            KillChainPhase::Exfiltrate => "exfiltrate",
            KillChainPhase::Report => "report",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RedTeamExercise {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub scope: Vec<String>,
    pub phase: KillChainPhase,
    pub status: String, // "running" | "completed" | "aborted"
    pub findings: Vec<String>,
    pub mitre_techniques: Vec<String>,
    pub started_at: String,
    pub completed_at: Option<String>,
}

pub struct RedTeamManager {
    exercises: Arc<Mutex<HashMap<String, RedTeamExercise>>>,
}

impl RedTeamManager {
    pub fn new() -> Self {
        Self {
            exercises: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn start(
        &self,
        tenant_id: &str,
        name: &str,
        scope: Vec<String>,
    ) -> WireResult<RedTeamExercise> {
        if tenant_id.is_empty() || name.is_empty() || scope.is_empty() {
            return Err(WireError::Validation(
                "tenant_id, name, scope required".into(),
            ));
        }
        let ex = RedTeamExercise {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            name: name.to_string(),
            scope,
            phase: KillChainPhase::Recon,
            status: "running".to_string(),
            findings: Vec::new(),
            mitre_techniques: Vec::new(),
            started_at: utc_now(),
            completed_at: None,
        };
        self.exercises
            .lock()
            .await
            .insert(ex.id.clone(), ex.clone());
        Ok(ex)
    }

    pub async fn advance(
        &self,
        id: &str,
        finding: Option<String>,
        technique: Option<String>,
    ) -> WireResult<RedTeamExercise> {
        let mut ex = self.exercises.lock().await;
        let e = ex
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("exercise not found".into()))?;
        if let Some(f) = finding {
            e.findings.push(f);
        }
        if let Some(t) = technique {
            e.mitre_techniques.push(t);
        }
        e.phase = match e.phase {
            KillChainPhase::Recon => KillChainPhase::Weaponize,
            KillChainPhase::Weaponize => KillChainPhase::Deliver,
            KillChainPhase::Deliver => KillChainPhase::Exploit,
            KillChainPhase::Exploit => KillChainPhase::Persist,
            KillChainPhase::Persist => KillChainPhase::Exfiltrate,
            KillChainPhase::Exfiltrate => KillChainPhase::Report,
            KillChainPhase::Report => {
                e.status = "completed".to_string();
                e.completed_at = Some(utc_now());
                KillChainPhase::Report
            }
        };
        Ok(e.clone())
    }

    pub async fn get(&self, id: &str) -> Option<RedTeamExercise> {
        self.exercises.lock().await.get(id).cloned()
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<RedTeamExercise> {
        self.exercises
            .lock()
            .await
            .values()
            .filter(|e| e.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for RedTeamManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// DDoS Simulation & WAF Testing (task #28)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WafTestResult {
    pub id: String,
    pub target: String,
    pub attack_type: String, // "sqli" | "xss" | "ssrf" | "lfi" | "ddos"
    pub payload_count: u32,
    pub blocked_count: u32,
    pub bypass_count: u32,
    pub block_rate: f32,
    pub waf_effective: bool,
    pub tested_at: String,
}

pub struct WafTester {
    results: Arc<Mutex<Vec<WafTestResult>>>,
}

impl WafTester {
    pub fn new() -> Self {
        Self {
            results: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Run a controlled WAF test with a set of payloads.
    ///
    /// `blocked` is the number of payloads the WAF blocked (provided by the
    /// harness that actually sent the traffic). This computes the block rate
    /// and whether the WAF is effective (>= 90% block rate).
    pub async fn test(
        &self,
        target: &str,
        attack_type: &str,
        payload_count: u32,
        blocked: u32,
    ) -> WireResult<WafTestResult> {
        if target.is_empty() || payload_count == 0 {
            return Err(WireError::Validation(
                "target and payload_count required".into(),
            ));
        }
        let blocked = blocked.min(payload_count);
        let bypass = payload_count - blocked;
        let block_rate = blocked as f32 / payload_count as f32;
        let result = WafTestResult {
            id: Uuid::new_v4().to_string(),
            target: target.to_string(),
            attack_type: attack_type.to_string(),
            payload_count,
            blocked_count: blocked,
            bypass_count: bypass,
            block_rate,
            waf_effective: block_rate >= 0.90,
            tested_at: utc_now(),
        };
        self.results.lock().await.push(result.clone());
        Ok(result)
    }

    pub async fn list(&self) -> Vec<WafTestResult> {
        self.results.lock().await.clone()
    }
}

impl Default for WafTester {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Social Engineering Simulation (task #29)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PhishingCampaign {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub template: String,
    pub target_count: u32,
    pub sent_count: u32,
    pub click_count: u32,
    pub credential_count: u32,
    pub click_rate: f32,
    pub status: String, // "draft" | "running" | "completed"
    pub created_at: String,
}

pub struct SocialEngagement {
    campaigns: Arc<Mutex<HashMap<String, PhishingCampaign>>>,
}

impl SocialEngagement {
    pub fn new() -> Self {
        Self {
            campaigns: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn create(
        &self,
        tenant_id: &str,
        name: &str,
        template: &str,
        target_count: u32,
    ) -> WireResult<PhishingCampaign> {
        if tenant_id.is_empty() || name.is_empty() || target_count == 0 {
            return Err(WireError::Validation(
                "tenant_id, name, target_count required".into(),
            ));
        }
        let c = PhishingCampaign {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            name: name.to_string(),
            template: template.to_string(),
            target_count,
            sent_count: 0,
            click_count: 0,
            credential_count: 0,
            click_rate: 0.0,
            status: "draft".to_string(),
            created_at: utc_now(),
        };
        self.campaigns.lock().await.insert(c.id.clone(), c.clone());
        Ok(c)
    }

    /// Record campaign sends and clicks.
    pub async fn record(
        &self,
        id: &str,
        sent: u32,
        clicks: u32,
        creds: u32,
    ) -> WireResult<PhishingCampaign> {
        let mut campaigns = self.campaigns.lock().await;
        let c = campaigns
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("campaign not found".into()))?;
        c.sent_count += sent;
        c.click_count += clicks;
        c.credential_count += creds;
        c.click_rate = if c.sent_count > 0 {
            c.click_count as f32 / c.sent_count as f32
        } else {
            0.0
        };
        if c.sent_count >= c.target_count {
            c.status = "completed".to_string();
        } else {
            c.status = "running".to_string();
        }
        Ok(c.clone())
    }

    pub async fn get(&self, id: &str) -> Option<PhishingCampaign> {
        self.campaigns.lock().await.get(id).cloned()
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<PhishingCampaign> {
        self.campaigns
            .lock()
            .await
            .values()
            .filter(|c| c.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for SocialEngagement {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn red_team_kill_chain() {
        let m = RedTeamManager::new();
        let mut e = m
            .start("t1", "op1", vec!["example.com".into()])
            .await
            .unwrap();
        for _ in 0..6 {
            e = m
                .advance(&e.id, Some("finding".into()), Some("T1595".into()))
                .await
                .unwrap();
        }
        let done = m.advance(&e.id, None, None).await.unwrap();
        assert_eq!(done.status, "completed");
        assert!(done.completed_at.is_some());
        assert_eq!(done.findings.len(), 6);
    }

    #[tokio::test]
    async fn waf_effectiveness() {
        let w = WafTester::new();
        let r = w.test("api.example.com", "sqli", 100, 95).await.unwrap();
        assert!(r.waf_effective);
        assert!((r.block_rate - 0.95).abs() < 1e-6);
        let r2 = w.test("api.example.com", "xss", 100, 50).await.unwrap();
        assert!(!r2.waf_effective);
    }

    #[tokio::test]
    async fn phishing_analytics() {
        let s = SocialEngagement::new();
        let c = s.create("t1", "q4", "template", 100).await.unwrap();
        let c = s.record(&c.id, 100, 25, 5).await.unwrap();
        assert_eq!(c.status, "completed");
        assert!((c.click_rate - 0.25).abs() < 1e-6);
    }
}
