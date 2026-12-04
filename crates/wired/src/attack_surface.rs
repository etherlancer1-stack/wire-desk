//! Attack surface management, continuous pentesting, & exploit verification.
//!
//! - ASM: continuous discovery of external assets, shadow IT, exposed services.
//! - Continuous pentesting: scheduled recon → scan → exploit → report.
//! - AI-generated exploit verification: confirm CVEs are actually exploitable
//!   in the customer's environment.
//! (roadmap tasks #17, #18, #19)
#![allow(clippy::doc_lazy_continuation)]

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Attack Surface Management (task #18)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExternalAsset {
    pub id: String,
    pub tenant_id: String,
    pub asset_type: String, // "domain" | "subdomain" | "ip" | "service" | "certificate"
    pub value: String,
    pub source: String,   // "subfinder" | "crtsh" | "shodan" | "manual"
    pub is_known: bool,   // false => shadow IT
    pub exposure: String, // "public" | "internal"
    pub risk_score: f32,  // 0.0-100.0
    pub first_seen: String,
    pub last_seen: String,
    pub tags: Vec<String>,
}

pub struct AsmManager {
    assets: Arc<Mutex<HashMap<String, ExternalAsset>>>,
}

impl AsmManager {
    pub fn new() -> Self {
        Self {
            assets: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Register or update a discovered asset.
    pub async fn upsert(&self, mut asset: ExternalAsset) -> WireResult<ExternalAsset> {
        if asset.tenant_id.is_empty() || asset.value.is_empty() {
            return Err(WireError::Validation("tenant_id and value required".into()));
        }
        asset.risk_score = asset.risk_score.clamp(0.0, 100.0);
        if asset.id.is_empty() {
            asset.id = Uuid::new_v4().to_string();
        }
        if asset.first_seen.is_empty() {
            asset.first_seen = utc_now();
        }
        asset.last_seen = utc_now();
        self.assets
            .lock()
            .await
            .insert(asset.id.clone(), asset.clone());
        Ok(asset)
    }

    /// List assets for a tenant, optionally only shadow IT.
    pub async fn list(&self, tenant_id: &str, shadow_only: bool) -> Vec<ExternalAsset> {
        self.assets
            .lock()
            .await
            .values()
            .filter(|a| a.tenant_id == tenant_id)
            .filter(|a| !shadow_only || !a.is_known)
            .cloned()
            .collect()
    }

    /// Attack surface summary.
    pub async fn summary(&self, tenant_id: &str) -> SurfaceSummary {
        let assets = self.assets.lock().await;
        let list: Vec<&ExternalAsset> = assets
            .values()
            .filter(|a| a.tenant_id == tenant_id)
            .collect();
        let total = list.len();
        let shadow = list.iter().filter(|a| !a.is_known).count();
        let public = list.iter().filter(|a| a.exposure == "public").count();
        let avg_risk = if total > 0 {
            list.iter().map(|a| a.risk_score).sum::<f32>() / total as f32
        } else {
            0.0
        };
        SurfaceSummary {
            total_assets: total,
            shadow_it: shadow,
            public_exposure: public,
            avg_risk_score: avg_risk,
        }
    }
}

impl Default for AsmManager {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SurfaceSummary {
    pub total_assets: usize,
    pub shadow_it: usize,
    pub public_exposure: usize,
    pub avg_risk_score: f32,
}

// ============================================================
// Continuous Pentesting (task #17)
// ============================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PentestPhase {
    Recon,
    Scan,
    Exploit,
    Report,
}

impl PentestPhase {
    pub fn as_str(&self) -> &'static str {
        match self {
            PentestPhase::Recon => "recon",
            PentestPhase::Scan => "scan",
            PentestPhase::Exploit => "exploit",
            PentestPhase::Report => "report",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PentestRun {
    pub id: String,
    pub tenant_id: String,
    pub target_scope: Vec<String>,
    pub phase: PentestPhase,
    pub status: String, // "running" | "passed" | "failed"
    pub findings_count: usize,
    pub schedule: String, // cron expression
    pub started_at: String,
    pub completed_at: Option<String>,
}

pub struct ContinuousPentest {
    runs: Arc<Mutex<HashMap<String, PentestRun>>>,
}

impl ContinuousPentest {
    pub fn new() -> Self {
        Self {
            runs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Start a continuous pentest run.
    pub async fn start(
        &self,
        tenant_id: &str,
        scope: Vec<String>,
        schedule: &str,
    ) -> WireResult<PentestRun> {
        if tenant_id.is_empty() || scope.is_empty() {
            return Err(WireError::Validation("tenant_id and scope required".into()));
        }
        if scope.len() > 1000 {
            return Err(WireError::Validation("scope too large (max 1000)".into()));
        }
        let run = PentestRun {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            target_scope: scope,
            phase: PentestPhase::Recon,
            status: "running".to_string(),
            findings_count: 0,
            schedule: schedule.to_string(),
            started_at: utc_now(),
            completed_at: None,
        };
        self.runs.lock().await.insert(run.id.clone(), run.clone());
        Ok(run)
    }

    /// Advance a run to the next phase.
    pub async fn advance(&self, id: &str, findings: usize) -> WireResult<PentestRun> {
        let mut runs = self.runs.lock().await;
        let run = runs
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("run not found".into()))?;
        run.findings_count += findings;
        run.phase = match run.phase {
            PentestPhase::Recon => PentestPhase::Scan,
            PentestPhase::Scan => PentestPhase::Exploit,
            PentestPhase::Exploit => PentestPhase::Report,
            PentestPhase::Report => {
                run.status = "passed".to_string();
                run.completed_at = Some(utc_now());
                PentestPhase::Report
            }
        };
        Ok(run.clone())
    }

    pub async fn get(&self, id: &str) -> Option<PentestRun> {
        self.runs.lock().await.get(id).cloned()
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<PentestRun> {
        self.runs
            .lock()
            .await
            .values()
            .filter(|r| r.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for ContinuousPentest {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// AI-Generated Exploit Verification (task #19)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExploitVerification {
    pub id: String,
    pub tenant_id: String,
    pub cve: String,
    pub target: String,
    pub is_exploitable: bool,
    pub confidence: f32,
    pub method: String, // "active" | "passive" | "config-analysis"
    pub evidence: String,
    pub verified_at: String,
}

pub struct ExploitVerifier {
    verifications: Arc<Mutex<Vec<ExploitVerification>>>,
}

impl ExploitVerifier {
    pub fn new() -> Self {
        Self {
            verifications: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Verify whether a CVE is exploitable in the target environment.
    ///
    /// `indicators` describes the target (e.g. installed version, config).
    /// A CVE is deemed exploitable when the indicator matches the vulnerable
    /// version range and no mitigation is present.
    pub async fn verify(
        &self,
        tenant_id: &str,
        cve: &str,
        target: &str,
        indicators: &HashMap<String, String>,
    ) -> WireResult<ExploitVerification> {
        if tenant_id.is_empty() || cve.is_empty() || target.is_empty() {
            return Err(WireError::Validation(
                "tenant_id, cve, target required".into(),
            ));
        }
        let version = indicators.get("version").cloned().unwrap_or_default();
        let mitigated = indicators
            .get("mitigated")
            .map(|v| v == "true")
            .unwrap_or(false);
        let vulnerable_range = indicators
            .get("vulnerable_range")
            .cloned()
            .unwrap_or_default();

        let is_exploitable =
            !mitigated && !version.is_empty() && version_in_range(&version, &vulnerable_range);
        let confidence = if is_exploitable {
            0.85
        } else if mitigated {
            0.9
        } else {
            0.4
        };
        let method = if is_exploitable {
            "config-analysis"
        } else {
            "passive"
        };

        let v = ExploitVerification {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            cve: cve.to_string(),
            target: target.to_string(),
            is_exploitable,
            confidence,
            method: method.to_string(),
            evidence: format!(
                "version={} range={} mitigated={}",
                version, vulnerable_range, mitigated
            ),
            verified_at: utc_now(),
        };
        self.verifications.lock().await.push(v.clone());
        Ok(v)
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<ExploitVerification> {
        self.verifications
            .lock()
            .await
            .iter()
            .filter(|v| v.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for ExploitVerifier {
    fn default() -> Self {
        Self::new()
    }
}

/// Very small semver-ish range check: "1.2.3" within ">=1.0.0,<2.0.0".
fn version_in_range(version: &str, range: &str) -> bool {
    if range.is_empty() {
        return true;
    }
    let parse = |s: &str| -> (u32, u32, u32) {
        let mut it = s.trim().split('.');
        let a = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
        let b = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
        let c = it.next().and_then(|x| x.parse().ok()).unwrap_or(0);
        (a, b, c)
    };
    let v = parse(version);
    for part in range.split(',') {
        let part = part.trim();
        if let Some(rest) = part.strip_prefix(">=") {
            if v < parse(rest) {
                return false;
            }
        } else if let Some(rest) = part.strip_prefix("<") {
            if v >= parse(rest) {
                return false;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn asm_shadow_it() {
        let m = AsmManager::new();
        m.upsert(ExternalAsset {
            id: String::new(),
            tenant_id: "t1".into(),
            asset_type: "subdomain".into(),
            value: "shadow.example.com".into(),
            source: "crtsh".into(),
            is_known: false,
            exposure: "public".into(),
            risk_score: 70.0,
            first_seen: String::new(),
            last_seen: String::new(),
            tags: vec![],
        })
        .await
        .unwrap();
        let s = m.summary("t1").await;
        assert_eq!(s.shadow_it, 1);
        assert_eq!(s.total_assets, 1);
    }

    #[tokio::test]
    async fn pentest_phases() {
        let p = ContinuousPentest::new();
        let mut run = p
            .start("t1", vec!["example.com".into()], "0 2 * * *")
            .await
            .unwrap();
        run = p.advance(&run.id, 3).await.unwrap();
        assert_eq!(run.phase, PentestPhase::Scan);
        p.advance(&run.id, 0).await.unwrap();
        run = p.advance(&run.id, 0).await.unwrap();
        run = p.advance(&run.id, 0).await.unwrap();
        assert_eq!(run.status, "passed");
        assert!(run.completed_at.is_some());
    }

    #[tokio::test]
    async fn exploit_verify() {
        let v = ExploitVerifier::new();
        let mut ind = HashMap::new();
        ind.insert("version".to_string(), "1.5.0".to_string());
        ind.insert("vulnerable_range".to_string(), ">=1.0.0,<2.0.0".to_string());
        let r = v.verify("t1", "CVE-2024-1", "host1", &ind).await.unwrap();
        assert!(r.is_exploitable);
    }
}
