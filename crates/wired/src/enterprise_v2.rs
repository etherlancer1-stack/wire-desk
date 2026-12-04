//! Enterprise v2: data residency, SLA, dedicated infrastructure, custom model
//! deployment, white-label/OEM, procurement, contracts, customer success,
//! partner program, and onboarding.
//!
//! These unlock $10K–$100K+ ACV enterprise deals (roadmap tasks #35-45).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Data Residency (task #35)
// ============================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Region {
    UsEast,
    UsWest,
    EuCentral,
    EuWest,
    Apac,
}

impl Region {
    pub fn as_str(&self) -> &'static str {
        match self {
            Region::UsEast => "us-east-1",
            Region::UsWest => "us-west-2",
            Region::EuCentral => "eu-central-1",
            Region::EuWest => "eu-west-1",
            Region::Apac => "ap-southeast-1",
        }
    }

    #[allow(clippy::should_implement_trait)]
    pub fn from_str(s: &str) -> Option<Self> {
        Some(match s {
            "us-east-1" => Region::UsEast,
            "us-west-2" => Region::UsWest,
            "eu-central-1" => Region::EuCentral,
            "eu-west-1" => Region::EuWest,
            "ap-southeast-1" => Region::Apac,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResidencyPolicy {
    pub tenant_id: String,
    pub primary_region: Region,
    pub replica_regions: Vec<Region>,
    pub gdpr_compliant: bool,
    pub ccpa_compliant: bool,
    pub data_localization: bool,
    pub updated_at: String,
}

pub struct ResidencyManager {
    policies: Arc<Mutex<HashMap<String, ResidencyPolicy>>>,
}

impl ResidencyManager {
    pub fn new() -> Self {
        Self {
            policies: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn set(&self, policy: ResidencyPolicy) -> WireResult<ResidencyPolicy> {
        if policy.tenant_id.is_empty() {
            return Err(WireError::Validation("tenant_id required".into()));
        }
        let mut p = policy;
        p.updated_at = utc_now();
        self.policies
            .lock()
            .await
            .insert(p.tenant_id.clone(), p.clone());
        Ok(p)
    }

    pub async fn get(&self, tenant_id: &str) -> Option<ResidencyPolicy> {
        self.policies.lock().await.get(tenant_id).cloned()
    }

    pub async fn list(&self) -> Vec<ResidencyPolicy> {
        self.policies.lock().await.values().cloned().collect()
    }
}

impl Default for ResidencyManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// SLA & Uptime Guarantees (task #36)
// ============================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SlaTier {
    Standard,        // 99.9%
    Premium,         // 99.95%
    MissionCritical, // 99.99%
}

impl SlaTier {
    pub fn uptime_pct(&self) -> f32 {
        match self {
            SlaTier::Standard => 99.9,
            SlaTier::Premium => 99.95,
            SlaTier::MissionCritical => 99.99,
        }
    }

    pub fn credit_pct(&self) -> f32 {
        match self {
            SlaTier::Standard => 10.0,
            SlaTier::Premium => 25.0,
            SlaTier::MissionCritical => 50.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SlaAgreement {
    pub id: String,
    pub tenant_id: String,
    pub tier: SlaTier,
    pub monthly_fee_usd: f64,
    pub uptime_guarantee_pct: f32,
    pub credit_pct: f32,
    pub created_at: String,
}

pub struct SlaManager {
    agreements: Arc<Mutex<HashMap<String, SlaAgreement>>>,
}

impl SlaManager {
    pub fn new() -> Self {
        Self {
            agreements: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn create(
        &self,
        tenant_id: &str,
        tier: SlaTier,
        monthly_fee_usd: f64,
    ) -> WireResult<SlaAgreement> {
        if tenant_id.is_empty() {
            return Err(WireError::Validation("tenant_id required".into()));
        }
        let a = SlaAgreement {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            tier,
            monthly_fee_usd,
            uptime_guarantee_pct: tier.uptime_pct(),
            credit_pct: tier.credit_pct(),
            created_at: utc_now(),
        };
        self.agreements.lock().await.insert(a.id.clone(), a.clone());
        Ok(a)
    }

    /// Compute service credit for a month with given uptime.
    pub fn compute_credit(agreement: &SlaAgreement, actual_uptime_pct: f32) -> f64 {
        if actual_uptime_pct >= agreement.uptime_guarantee_pct {
            0.0
        } else {
            agreement.monthly_fee_usd * ((agreement.credit_pct / 100.0) as f64)
        }
    }

    pub async fn get(&self, tenant_id: &str) -> Option<SlaAgreement> {
        self.agreements
            .lock()
            .await
            .values()
            .find(|a| a.tenant_id == tenant_id)
            .cloned()
    }
}

impl Default for SlaManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Dedicated Agent Infrastructure (task #37)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DedicatedRunner {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub region: Region,
    pub instance_type: String,
    pub agent_slots: u32,
    pub is_active: bool,
    pub created_at: String,
}

pub struct DedicatedInfra {
    runners: Arc<Mutex<HashMap<String, DedicatedRunner>>>,
}

impl DedicatedInfra {
    pub fn new() -> Self {
        Self {
            runners: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn provision(
        &self,
        tenant_id: &str,
        name: &str,
        region: Region,
        instance_type: &str,
        slots: u32,
    ) -> WireResult<DedicatedRunner> {
        if tenant_id.is_empty() || name.is_empty() {
            return Err(WireError::Validation("tenant_id and name required".into()));
        }
        let r = DedicatedRunner {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            name: name.to_string(),
            region,
            instance_type: instance_type.to_string(),
            agent_slots: slots.clamp(1, 10_000),
            is_active: true,
            created_at: utc_now(),
        };
        self.runners.lock().await.insert(r.id.clone(), r.clone());
        Ok(r)
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<DedicatedRunner> {
        self.runners
            .lock()
            .await
            .values()
            .filter(|r| r.tenant_id == tenant_id)
            .cloned()
            .collect()
    }

    pub async fn total_slots(&self, tenant_id: &str) -> u32 {
        self.runners
            .lock()
            .await
            .values()
            .filter(|r| r.tenant_id == tenant_id && r.is_active)
            .map(|r| r.agent_slots)
            .sum()
    }
}

impl Default for DedicatedInfra {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Custom Model Deployment (task #38)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomModel {
    pub id: String,
    pub tenant_id: String,
    pub name: String,
    pub base_model: String,
    pub vpc_id: Option<String>,
    pub endpoint_url: Option<String>,
    pub status: String, // "deploying" | "ready" | "failed"
    pub created_at: String,
}

pub struct CustomModelManager {
    models: Arc<Mutex<HashMap<String, CustomModel>>>,
}

impl CustomModelManager {
    pub fn new() -> Self {
        Self {
            models: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn deploy(
        &self,
        tenant_id: &str,
        name: &str,
        base_model: &str,
        vpc_id: Option<&str>,
    ) -> WireResult<CustomModel> {
        if tenant_id.is_empty() || name.is_empty() || base_model.is_empty() {
            return Err(WireError::Validation(
                "tenant_id, name, base_model required".into(),
            ));
        }
        let m = CustomModel {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            name: name.to_string(),
            base_model: base_model.to_string(),
            vpc_id: vpc_id.map(String::from),
            endpoint_url: None,
            status: "deploying".to_string(),
            created_at: utc_now(),
        };
        self.models.lock().await.insert(m.id.clone(), m.clone());
        Ok(m)
    }

    pub async fn mark_ready(&self, id: &str, endpoint: &str) -> WireResult<CustomModel> {
        let mut models = self.models.lock().await;
        let m = models
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("model not found".into()))?;
        m.status = "ready".to_string();
        m.endpoint_url = Some(endpoint.to_string());
        Ok(m.clone())
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<CustomModel> {
        self.models
            .lock()
            .await
            .values()
            .filter(|m| m.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for CustomModelManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// White-label / OEM (task #40)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WhiteLabelConfig {
    pub partner_id: String,
    pub brand_name: String,
    pub logo_url: Option<String>,
    pub primary_color: String,
    pub custom_domain: Option<String>,
    pub hide_powered_by: bool,
    pub annual_fee_usd: f64,
    pub created_at: String,
}

pub struct WhiteLabelManager {
    configs: Arc<Mutex<HashMap<String, WhiteLabelConfig>>>,
}

impl WhiteLabelManager {
    pub fn new() -> Self {
        Self {
            configs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn configure(&self, mut cfg: WhiteLabelConfig) -> WireResult<WhiteLabelConfig> {
        if cfg.partner_id.is_empty() || cfg.brand_name.is_empty() {
            return Err(WireError::Validation(
                "partner_id and brand_name required".into(),
            ));
        }
        if cfg.created_at.is_empty() {
            cfg.created_at = utc_now();
        }
        self.configs
            .lock()
            .await
            .insert(cfg.partner_id.clone(), cfg.clone());
        Ok(cfg)
    }

    pub async fn get(&self, partner_id: &str) -> Option<WhiteLabelConfig> {
        self.configs.lock().await.get(partner_id).cloned()
    }
}

impl Default for WhiteLabelManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Procurement & Security Questionnaires (task #41)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Questionnaire {
    pub id: String,
    pub framework: String, // "CAIQ" | "SIG" | "custom"
    pub question: String,
    pub answer: String,
    pub evidence_url: Option<String>,
}

pub struct ProcurementLibrary {
    answers: Vec<Questionnaire>,
}

impl ProcurementLibrary {
    pub fn new() -> Self {
        let answers = vec![
            Questionnaire {
                id: "q1".into(),
                framework: "CAIQ".into(),
                question: "Is data encrypted at rest?".into(),
                answer: "Yes, AES-256 encryption at rest.".into(),
                evidence_url: None,
            },
            Questionnaire {
                id: "q2".into(),
                framework: "CAIQ".into(),
                question: "Is data encrypted in transit?".into(),
                answer: "Yes, TLS 1.3 in transit.".into(),
                evidence_url: None,
            },
            Questionnaire {
                id: "q3".into(),
                framework: "SIG".into(),
                question: "Do you have MFA?".into(),
                answer: "Yes, MFA enforced for all users.".into(),
                evidence_url: None,
            },
            Questionnaire {
                id: "q4".into(),
                framework: "SIG".into(),
                question: "Is there an incident response plan?".into(),
                answer: "Yes, documented and tested annually.".into(),
                evidence_url: None,
            },
        ];
        Self { answers }
    }

    pub fn list(&self, framework: Option<&str>) -> Vec<Questionnaire> {
        self.answers
            .iter()
            .filter(|q| framework.map(|f| q.framework == f).unwrap_or(true))
            .cloned()
            .collect()
    }
}

impl Default for ProcurementLibrary {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Custom Contract & Invoicing (task #42)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Contract {
    pub id: String,
    pub tenant_id: String,
    pub r#type: String, // "annual_prepay" | "po_based" | "custom"
    pub total_value_usd: f64,
    pub payment_terms: String, // "net30" | "net60" | "net90"
    pub po_number: Option<String>,
    pub start_date: String,
    pub end_date: String,
    pub status: String, // "draft" | "active" | "expired"
    pub created_at: String,
}

pub struct ContractManager {
    contracts: Arc<Mutex<HashMap<String, Contract>>>,
}

impl ContractManager {
    pub fn new() -> Self {
        Self {
            contracts: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn create(
        &self,
        tenant_id: &str,
        contract_type: &str,
        total: f64,
        terms: &str,
        po: Option<&str>,
    ) -> WireResult<Contract> {
        if tenant_id.is_empty() || total <= 0.0 {
            return Err(WireError::Validation(
                "tenant_id and positive total required".into(),
            ));
        }
        let now = chrono::Utc::now();
        let end = now + chrono::Duration::days(365);
        let c = Contract {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            r#type: contract_type.to_string(),
            total_value_usd: total,
            payment_terms: terms.to_string(),
            po_number: po.map(String::from),
            start_date: now.to_rfc3339(),
            end_date: end.to_rfc3339(),
            status: "draft".to_string(),
            created_at: utc_now(),
        };
        self.contracts.lock().await.insert(c.id.clone(), c.clone());
        Ok(c)
    }

    pub async fn activate(&self, id: &str) -> WireResult<Contract> {
        let mut contracts = self.contracts.lock().await;
        let c = contracts
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("contract not found".into()))?;
        c.status = "active".to_string();
        Ok(c.clone())
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<Contract> {
        self.contracts
            .lock()
            .await
            .values()
            .filter(|c| c.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for ContractManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Customer Success Portal (task #43)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HealthScore {
    pub tenant_id: String,
    pub usage_score: f32, // 0-100
    pub engagement_score: f32,
    pub support_score: f32,
    pub overall: f32,
    pub renewal_risk: String, // "low" | "medium" | "high"
    pub computed_at: String,
}

pub struct CustomerSuccess {
    scores: Arc<Mutex<HashMap<String, HealthScore>>>,
}

impl CustomerSuccess {
    pub fn new() -> Self {
        Self {
            scores: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn compute(
        &self,
        tenant_id: &str,
        usage: f32,
        engagement: f32,
        support: f32,
    ) -> HealthScore {
        let usage = usage.clamp(0.0, 100.0);
        let engagement = engagement.clamp(0.0, 100.0);
        let support = support.clamp(0.0, 100.0);
        let overall = usage * 0.5 + engagement * 0.3 + support * 0.2;
        let renewal_risk = if overall >= 70.0 {
            "low"
        } else if overall >= 40.0 {
            "medium"
        } else {
            "high"
        };
        let score = HealthScore {
            tenant_id: tenant_id.to_string(),
            usage_score: usage,
            engagement_score: engagement,
            support_score: support,
            overall,
            renewal_risk: renewal_risk.to_string(),
            computed_at: utc_now(),
        };
        self.scores
            .lock()
            .await
            .insert(tenant_id.to_string(), score.clone());
        score
    }

    pub async fn get(&self, tenant_id: &str) -> Option<HealthScore> {
        self.scores.lock().await.get(tenant_id).cloned()
    }
}

impl Default for CustomerSuccess {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Partner Program (task #44)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Partner {
    pub id: String,
    pub name: String,
    pub partner_type: String, // "reseller" | "msp" | "consultancy" | "referral"
    pub margin_pct: f32,
    pub tier: String, // "silver" | "gold" | "platinum"
    pub is_active: bool,
    pub created_at: String,
}

pub struct PartnerProgram {
    partners: Arc<Mutex<HashMap<String, Partner>>>,
}

impl PartnerProgram {
    pub fn new() -> Self {
        Self {
            partners: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn enroll(
        &self,
        name: &str,
        partner_type: &str,
        margin_pct: f32,
    ) -> WireResult<Partner> {
        if name.is_empty() {
            return Err(WireError::Validation("name required".into()));
        }
        let tier = if margin_pct >= 30.0 {
            "platinum"
        } else if margin_pct >= 20.0 {
            "gold"
        } else {
            "silver"
        };
        let p = Partner {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            partner_type: partner_type.to_string(),
            margin_pct: margin_pct.clamp(0.0, 50.0),
            tier: tier.to_string(),
            is_active: true,
            created_at: utc_now(),
        };
        self.partners.lock().await.insert(p.id.clone(), p.clone());
        Ok(p)
    }

    pub async fn list(&self) -> Vec<Partner> {
        self.partners.lock().await.values().cloned().collect()
    }
}

impl Default for PartnerProgram {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Enterprise Onboarding (task #45)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OnboardingEngagement {
    pub id: String,
    pub tenant_id: String,
    pub r#type: String, // "white_glove" | "custom_training" | "migration"
    pub fee_usd: f64,
    pub status: String, // "scheduled" | "in_progress" | "completed"
    pub milestones: Vec<String>,
    pub created_at: String,
}

pub struct OnboardingManager {
    engagements: Arc<Mutex<HashMap<String, OnboardingEngagement>>>,
}

impl OnboardingManager {
    pub fn new() -> Self {
        Self {
            engagements: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub async fn schedule(
        &self,
        tenant_id: &str,
        engagement_type: &str,
        fee: f64,
    ) -> WireResult<OnboardingEngagement> {
        if tenant_id.is_empty() {
            return Err(WireError::Validation("tenant_id required".into()));
        }
        let e = OnboardingEngagement {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            r#type: engagement_type.to_string(),
            fee_usd: fee.max(0.0),
            status: "scheduled".to_string(),
            milestones: vec![
                "kickoff".into(),
                "setup".into(),
                "training".into(),
                "handoff".into(),
            ],
            created_at: utc_now(),
        };
        self.engagements
            .lock()
            .await
            .insert(e.id.clone(), e.clone());
        Ok(e)
    }

    pub async fn list(&self, tenant_id: &str) -> Vec<OnboardingEngagement> {
        self.engagements
            .lock()
            .await
            .values()
            .filter(|e| e.tenant_id == tenant_id)
            .cloned()
            .collect()
    }
}

impl Default for OnboardingManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sla_credit() {
        let mgr = SlaManager::default();
        let a = SlaAgreement {
            id: "x".into(),
            tenant_id: "t1".into(),
            tier: SlaTier::Premium,
            monthly_fee_usd: 1000.0,
            uptime_guarantee_pct: 99.95,
            credit_pct: 25.0,
            created_at: utc_now(),
        };
        assert_eq!(SlaManager::compute_credit(&a, 99.99), 0.0);
        assert_eq!(SlaManager::compute_credit(&a, 99.0), 250.0);
        let _ = mgr;
    }

    #[tokio::test]
    async fn health_score_risk() {
        let cs = CustomerSuccess::new();
        let s = cs.compute("t1", 20.0, 20.0, 20.0).await;
        assert_eq!(s.renewal_risk, "high");
        let s2 = cs.compute("t2", 90.0, 90.0, 90.0).await;
        assert_eq!(s2.renewal_risk, "low");
    }

    #[tokio::test]
    async fn partner_tier() {
        let pp = PartnerProgram::new();
        let p = pp.enroll("Acme", "reseller", 30.0).await.unwrap();
        assert_eq!(p.tier, "platinum");
    }
}
