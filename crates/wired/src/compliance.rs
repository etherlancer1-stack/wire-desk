//! Automated compliance reporting & trust framework.
//!
//! Generates evidence-backed audit reports for SOC 2, ISO 27001, PCI-DSS,
//! GDPR/CCPA, and an AI safety/ethics framework. These unlock enterprise
//! deals in regulated industries (roadmap tasks #20, #96-99).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Supported compliance frameworks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Framework {
    Soc2Type2,
    Iso27001,
    PciDss,
    Gdpr,
    Ccpa,
    AiSafety,
}

impl Framework {
    pub fn as_str(&self) -> &'static str {
        match self {
            Framework::Soc2Type2 => "soc2_type2",
            Framework::Iso27001 => "iso27001",
            Framework::PciDss => "pci_dss",
            Framework::Gdpr => "gdpr",
            Framework::Ccpa => "ccpa",
            Framework::AiSafety => "ai_safety",
        }
    }

    #[allow(clippy::should_implement_trait)]
    pub fn from_str(s: &str) -> Option<Self> {
        Some(match s.to_lowercase().as_str() {
            "soc2_type2" | "soc2" => Framework::Soc2Type2,
            "iso27001" => Framework::Iso27001,
            "pci_dss" | "pci" => Framework::PciDss,
            "gdpr" => Framework::Gdpr,
            "ccpa" => Framework::Ccpa,
            "ai_safety" => Framework::AiSafety,
            _ => return None,
        })
    }

    /// The control families assessed for this framework.
    pub fn controls(&self) -> Vec<Control> {
        match self {
            Framework::Soc2Type2 => vec![
                Control::new(
                    "CC6.1",
                    "Logical access controls",
                    "Access is restricted to authorized users.",
                ),
                Control::new(
                    "CC6.2",
                    "Authentication",
                    "Strong authentication is enforced.",
                ),
                Control::new(
                    "CC7.1",
                    "Vulnerability management",
                    "Vulnerabilities are detected and remediated.",
                ),
                Control::new("CC7.2", "Monitoring", "Systems are continuously monitored."),
                Control::new(
                    "CC8.1",
                    "Change management",
                    "Changes are authorized and tested.",
                ),
                Control::new(
                    "A1.2",
                    "Availability",
                    "System availability meets commitments.",
                ),
            ],
            Framework::Iso27001 => vec![
                Control::new(
                    "A.5.1",
                    "Information security policies",
                    "Policies are documented and current.",
                ),
                Control::new(
                    "A.8.8",
                    "Technical vulnerability management",
                    "Technical vulnerabilities are managed.",
                ),
                Control::new(
                    "A.8.9",
                    "Configuration management",
                    "Configurations are hardened.",
                ),
                Control::new(
                    "A.8.16",
                    "Monitoring activities",
                    "Networks and systems are monitored.",
                ),
            ],
            Framework::PciDss => vec![
                Control::new(
                    "1.2",
                    "Firewall configuration",
                    "Firewalls are configured and maintained.",
                ),
                Control::new(
                    "3.4",
                    "Cardholder data protection",
                    "Stored cardholder data is protected.",
                ),
                Control::new(
                    "6.2",
                    "Secure development",
                    "Systems are developed securely.",
                ),
                Control::new("10.2", "Audit logging", "Access is logged and monitored."),
            ],
            Framework::Gdpr => vec![
                Control::new(
                    "Art.5",
                    "Data minimization",
                    "Only necessary data is collected.",
                ),
                Control::new(
                    "Art.17",
                    "Right to erasure",
                    "Data can be deleted on request.",
                ),
                Control::new(
                    "Art.30",
                    "Records of processing",
                    "Processing activities are documented.",
                ),
                Control::new(
                    "Art.32",
                    "Security of processing",
                    "Appropriate technical measures are in place.",
                ),
            ],
            Framework::Ccpa => vec![
                Control::new(
                    "1.100",
                    "Right to know",
                    "Consumers can request their data.",
                ),
                Control::new(
                    "1.110",
                    "Right to delete",
                    "Consumers can request deletion.",
                ),
                Control::new(
                    "1.120",
                    "Right to opt-out",
                    "Consumers can opt out of sale.",
                ),
            ],
            Framework::AiSafety => vec![
                Control::new(
                    "AI-1",
                    "Transparency",
                    "AI outputs are identifiable as AI-generated.",
                ),
                Control::new("AI-2", "Bias audits", "Models are audited for bias."),
                Control::new(
                    "AI-3",
                    "Human oversight",
                    "Humans can override AI decisions.",
                ),
                Control::new(
                    "AI-4",
                    "Data provenance",
                    "Training data provenance is tracked.",
                ),
            ],
        }
    }
}

/// A compliance control and its assessed state.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Control {
    pub id: String,
    pub name: String,
    pub description: String,
    pub status: String, // "compliant" | "partial" | "non_compliant" | "not_applicable"
    pub evidence: Vec<String>,
}

impl Control {
    pub fn new(id: &str, name: &str, description: &str) -> Self {
        Self {
            id: id.to_string(),
            name: name.to_string(),
            description: description.to_string(),
            status: "not_applicable".to_string(),
            evidence: Vec::new(),
        }
    }
}

/// A generated compliance report.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComplianceReport {
    pub id: String,
    pub tenant_id: String,
    pub framework: Framework,
    pub title: String,
    pub overall_status: String, // "compliant" | "partial" | "non_compliant"
    pub compliant_controls: usize,
    pub total_controls: usize,
    pub score: f32, // 0.0-1.0
    pub controls: Vec<Control>,
    pub generated_at: String,
    pub valid_until: String,
}

/// Compliance manager.
pub struct ComplianceManager {
    reports: Arc<Mutex<HashMap<String, ComplianceReport>>>,
}

impl ComplianceManager {
    pub fn new() -> Self {
        Self {
            reports: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Generate a compliance report for a framework, assessing controls
    /// against evidence collected from the platform's own subsystems.
    pub async fn generate(
        &self,
        tenant_id: &str,
        framework: Framework,
        evidence: HashMap<String, Vec<String>>,
    ) -> WireResult<ComplianceReport> {
        if tenant_id.is_empty() {
            return Err(WireError::Validation("tenant_id required".into()));
        }

        let mut controls = framework.controls();
        let mut compliant = 0usize;
        for c in controls.iter_mut() {
            if let Some(ev) = evidence.get(&c.id) {
                c.evidence = ev.clone();
                c.status = if ev.is_empty() {
                    "non_compliant".to_string()
                } else {
                    "compliant".to_string()
                };
            }
            if c.status == "compliant" {
                compliant += 1;
            }
        }

        let total = controls.len();
        let score = if total > 0 {
            compliant as f32 / total as f32
        } else {
            0.0
        };
        let overall = if score >= 0.99 {
            "compliant"
        } else if score >= 0.5 {
            "partial"
        } else {
            "non_compliant"
        };

        let now = chrono::Utc::now();
        let valid_until = (now + chrono::Duration::days(90)).to_rfc3339();

        let report = ComplianceReport {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            framework,
            title: format!("{} Compliance Report", framework.as_str()),
            overall_status: overall.to_string(),
            compliant_controls: compliant,
            total_controls: total,
            score,
            controls,
            generated_at: utc_now(),
            valid_until,
        };
        self.reports
            .lock()
            .await
            .insert(report.id.clone(), report.clone());
        Ok(report)
    }

    /// Get a report.
    pub async fn get(&self, id: &str) -> Option<ComplianceReport> {
        self.reports.lock().await.get(id).cloned()
    }

    /// List reports for a tenant.
    pub async fn list(&self, tenant_id: &str) -> Vec<ComplianceReport> {
        self.reports
            .lock()
            .await
            .values()
            .filter(|r| r.tenant_id == tenant_id)
            .cloned()
            .collect()
    }

    /// Export a report as Markdown.
    pub fn to_markdown(report: &ComplianceReport) -> String {
        let mut md = format!(
            "# {}\n\n- **Tenant:** {}\n- **Framework:** {}\n- **Status:** {}\n- **Score:** {:.0}% ({}/{})\n- **Generated:** {}\n- **Valid until:** {}\n\n## Controls\n\n",
            report.title,
            report.tenant_id,
            report.framework.as_str(),
            report.overall_status,
            report.score * 100.0,
            report.compliant_controls,
            report.total_controls,
            report.generated_at,
            report.valid_until,
        );
        for c in &report.controls {
            md.push_str(&format!(
                "### {} — {} ({})\n{}\n\n- **Status:** {}\n",
                c.id, c.name, c.description, "", c.status
            ));
            if !c.evidence.is_empty() {
                md.push_str("- **Evidence:**\n");
                for e in &c.evidence {
                    md.push_str(&format!("  - {}\n", e));
                }
            }
            md.push('\n');
        }
        md
    }
}

impl Default for ComplianceManager {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn generate_scores_controls() {
        let mgr = ComplianceManager::new();
        let mut evidence = HashMap::new();
        evidence.insert("CC6.1".to_string(), vec!["IAM policy active".to_string()]);
        evidence.insert("CC6.2".to_string(), vec!["MFA enforced".to_string()]);
        let report = mgr
            .generate("t1", Framework::Soc2Type2, evidence)
            .await
            .unwrap();
        assert_eq!(report.total_controls, 6);
        assert_eq!(report.compliant_controls, 2);
        assert!(report.score > 0.0 && report.score < 1.0);
        assert_eq!(report.overall_status, "non_compliant");
    }

    #[test]
    fn framework_roundtrip() {
        assert_eq!(Framework::from_str("soc2"), Some(Framework::Soc2Type2));
        assert_eq!(Framework::from_str("iso27001"), Some(Framework::Iso27001));
        assert_eq!(Framework::from_str("unknown"), None);
    }
}
