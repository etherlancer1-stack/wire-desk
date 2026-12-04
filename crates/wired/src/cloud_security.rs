//! Cloud security posture management (CSPM) & container/Kubernetes security.
//!
//! Scans AWS/Azure/GCP resource configurations for misconfigurations and
//! container images / K8s manifests for policy violations (roadmap tasks
//! #25, #26).

use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Severity of a misconfiguration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Severity {
    Low,
    Medium,
    High,
    Critical,
}

impl Severity {
    pub fn as_str(&self) -> &'static str {
        match self {
            Severity::Low => "low",
            Severity::Medium => "medium",
            Severity::High => "high",
            Severity::Critical => "critical",
        }
    }
}

/// A cloud misconfiguration finding.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Misconfiguration {
    pub id: String,
    pub provider: String, // "aws" | "azure" | "gcp"
    pub account: String,
    pub resource_type: String,
    pub resource_id: String,
    pub rule_id: String,
    pub title: String,
    pub severity: Severity,
    pub description: String,
    pub remediation: String,
    pub is_compliant: bool,
    pub detected_at: String,
}

/// CSPM manager.
pub struct CspmManager {
    findings: Arc<Mutex<Vec<Misconfiguration>>>,
}

impl CspmManager {
    pub fn new() -> Self {
        Self {
            findings: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Evaluate a cloud resource against the built-in rule set.
    pub async fn evaluate(
        &self,
        provider: &str,
        account: &str,
        resource_type: &str,
        resource_id: &str,
        config: &HashMap<String, String>,
    ) -> Vec<Misconfiguration> {
        let mut findings = Vec::new();
        for rule in rules_for(provider) {
            let violated = (rule.check)(config);
            findings.push(Misconfiguration {
                id: Uuid::new_v4().to_string(),
                provider: provider.to_string(),
                account: account.to_string(),
                resource_type: resource_type.to_string(),
                resource_id: resource_id.to_string(),
                rule_id: rule.id.to_string(),
                title: rule.title.to_string(),
                severity: rule.severity,
                description: rule.description.to_string(),
                remediation: rule.remediation.to_string(),
                is_compliant: !violated,
                detected_at: utc_now(),
            });
        }
        self.findings.lock().await.extend(findings.clone());
        findings
    }

    /// Posture summary for an account.
    pub async fn summary(&self, account: &str) -> (usize, usize, f32) {
        let findings = self.findings.lock().await;
        let acct: Vec<&Misconfiguration> =
            findings.iter().filter(|f| f.account == account).collect();
        let total = acct.len();
        let compliant = acct.iter().filter(|f| f.is_compliant).count();
        let score = if total > 0 {
            compliant as f32 / total as f32
        } else {
            1.0
        };
        (compliant, total, score)
    }

    pub async fn findings(&self, account: &str) -> Vec<Misconfiguration> {
        self.findings
            .lock()
            .await
            .iter()
            .filter(|f| f.account == account)
            .cloned()
            .collect()
    }
}

impl Default for CspmManager {
    fn default() -> Self {
        Self::new()
    }
}

struct Rule {
    id: &'static str,
    title: &'static str,
    severity: Severity,
    description: &'static str,
    remediation: &'static str,
    check: fn(&HashMap<String, String>) -> bool, // returns true if VIOLATED
}

fn rules_for(provider: &str) -> Vec<Rule> {
    match provider {
        "aws" => vec![
            Rule {
                id: "S3-1",
                title: "S3 bucket public access",
                severity: Severity::High,
                description: "Bucket allows public read/write.",
                remediation: "Enable Block Public Access.",
                check: |c| c.get("public_access").map(|v| v == "true").unwrap_or(false),
            },
            Rule {
                id: "EC2-1",
                title: "Security group open to world",
                severity: Severity::Critical,
                description: "Ingress 0.0.0.0/0 on sensitive port.",
                remediation: "Restrict ingress to known CIDRs.",
                check: |c| c.get("open_ingress").map(|v| v == "true").unwrap_or(false),
            },
            Rule {
                id: "IAM-1",
                title: "Root account without MFA",
                severity: Severity::Critical,
                description: "Root account has no MFA.",
                remediation: "Enable MFA on root.",
                check: |c| c.get("root_mfa").map(|v| v != "true").unwrap_or(true),
            },
            Rule {
                id: "RDS-1",
                title: "RDS not encrypted",
                severity: Severity::High,
                description: "Storage is not encrypted at rest.",
                remediation: "Enable storage encryption.",
                check: |c| c.get("encrypted").map(|v| v != "true").unwrap_or(true),
            },
        ],
        "azure" => vec![
            Rule {
                id: "AZ-NSG-1",
                title: "NSG open to internet",
                severity: Severity::High,
                description: "Network security group allows any source.",
                remediation: "Restrict source ranges.",
                check: |c| c.get("open_nsg").map(|v| v == "true").unwrap_or(false),
            },
            Rule {
                id: "AZ-KEY-1",
                title: "Key Vault soft-delete disabled",
                severity: Severity::Medium,
                description: "Soft-delete not enabled.",
                remediation: "Enable soft-delete.",
                check: |c| c.get("soft_delete").map(|v| v != "true").unwrap_or(true),
            },
        ],
        "gcp" => vec![
            Rule {
                id: "GCP-FW-1",
                title: "Firewall allows all",
                severity: Severity::High,
                description: "Firewall rule allows 0.0.0.0/0.",
                remediation: "Restrict source ranges.",
                check: |c| c.get("open_fw").map(|v| v == "true").unwrap_or(false),
            },
            Rule {
                id: "GCP-BUCKET-1",
                title: "GCS bucket public",
                severity: Severity::High,
                description: "Bucket is publicly readable.",
                remediation: "Remove allUsers binding.",
                check: |c| c.get("public").map(|v| v == "true").unwrap_or(false),
            },
        ],
        _ => vec![],
    }
}

// ============================================================
// Container & Kubernetes Security (task #26)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContainerFinding {
    pub id: String,
    pub image: String,
    pub category: String, // "image" | "runtime" | "k8s-policy"
    pub rule: String,
    pub severity: Severity,
    pub message: String,
    pub remediation: String,
}

pub struct ContainerSecurity {
    findings: Arc<Mutex<Vec<ContainerFinding>>>,
}

impl ContainerSecurity {
    pub fn new() -> Self {
        Self {
            findings: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Scan a container image configuration.
    pub async fn scan_image(
        &self,
        image: &str,
        config: &HashMap<String, String>,
    ) -> Vec<ContainerFinding> {
        let mut out = Vec::new();
        // Rule: runs as root.
        if config
            .get("runs_as_root")
            .map(|v| v == "true")
            .unwrap_or(false)
        {
            out.push(ContainerFinding {
                id: Uuid::new_v4().to_string(),
                image: image.to_string(),
                category: "image".into(),
                rule: "root-user".into(),
                severity: Severity::High,
                message: "Container runs as root.".into(),
                remediation: "Set a non-root USER.".into(),
            });
        }
        // Rule: latest tag.
        if config.get("tag").map(|v| v == "latest").unwrap_or(false) {
            out.push(ContainerFinding {
                id: Uuid::new_v4().to_string(),
                image: image.to_string(),
                category: "image".into(),
                rule: "latest-tag".into(),
                severity: Severity::Medium,
                message: "Image uses mutable 'latest' tag.".into(),
                remediation: "Pin to a digest or version.".into(),
            });
        }
        // Rule: privileged.
        if config
            .get("privileged")
            .map(|v| v == "true")
            .unwrap_or(false)
        {
            out.push(ContainerFinding {
                id: Uuid::new_v4().to_string(),
                image: image.to_string(),
                category: "runtime".into(),
                rule: "privileged".into(),
                severity: Severity::Critical,
                message: "Container runs in privileged mode.".into(),
                remediation: "Remove privileged flag.".into(),
            });
        }
        self.findings.lock().await.extend(out.clone());
        out
    }

    /// Scan a Kubernetes manifest for policy violations.
    pub async fn scan_k8s(
        &self,
        manifest: &str,
        config: &HashMap<String, String>,
    ) -> Vec<ContainerFinding> {
        let mut out = Vec::new();
        if config
            .get("host_network")
            .map(|v| v == "true")
            .unwrap_or(false)
        {
            out.push(ContainerFinding {
                id: Uuid::new_v4().to_string(),
                image: manifest.to_string(),
                category: "k8s-policy".into(),
                rule: "host-network".into(),
                severity: Severity::High,
                message: "Pod uses hostNetwork.".into(),
                remediation: "Disable hostNetwork.".into(),
            });
        }
        if config
            .get("no_resource_limits")
            .map(|v| v == "true")
            .unwrap_or(false)
        {
            out.push(ContainerFinding {
                id: Uuid::new_v4().to_string(),
                image: manifest.to_string(),
                category: "k8s-policy".into(),
                rule: "no-limits".into(),
                severity: Severity::Medium,
                message: "Container has no CPU/memory limits.".into(),
                remediation: "Set resources.limits.".into(),
            });
        }
        self.findings.lock().await.extend(out.clone());
        out
    }

    pub async fn findings(&self) -> Vec<ContainerFinding> {
        self.findings.lock().await.clone()
    }
}

impl Default for ContainerSecurity {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn aws_public_bucket_flagged() {
        let mgr = CspmManager::new();
        let mut cfg = HashMap::new();
        cfg.insert("public_access".to_string(), "true".to_string());
        cfg.insert("root_mfa".to_string(), "true".to_string());
        cfg.insert("encrypted".to_string(), "true".to_string());
        let findings = mgr.evaluate("aws", "acct1", "s3", "bucket1", &cfg).await;
        let s3 = findings.iter().find(|f| f.rule_id == "S3-1").unwrap();
        assert!(!s3.is_compliant);
        let (compliant, total, _) = mgr.summary("acct1").await;
        assert_eq!(total, 4);
        assert_eq!(compliant, 3);
    }

    #[tokio::test]
    async fn container_root_and_privileged() {
        let mgr = ContainerSecurity::new();
        let mut cfg = HashMap::new();
        cfg.insert("runs_as_root".to_string(), "true".to_string());
        cfg.insert("privileged".to_string(), "true".to_string());
        let out = mgr.scan_image("nginx", &cfg).await;
        assert_eq!(out.len(), 2);
    }
}
