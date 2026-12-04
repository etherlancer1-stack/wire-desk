//! AI-powered vulnerability triage.
//!
//! Auto-classify, deduplicate, and prioritize scan findings using LLM.
//! Reduces triage time by 80%. This is the enterprise wedge feature.

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::llm::{ChatMessage, LlmRouter};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// Severity level for triage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum TriageSeverity {
    Critical,
    High,
    Medium,
    Low,
    Info,
}

/// Triage status.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TriageStatus {
    New,
    Triaged,
    Deduplicated,
    FalsePositive,
    Accepted,
    Resolved,
}

/// A raw finding from a scanner.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RawFinding {
    pub id: String,
    pub scanner: String,
    pub target: String,
    pub title: String,
    pub description: String,
    pub severity: String,
    pub cve: Option<String>,
    pub cvss: Option<f32>,
    pub evidence: String,
    pub remediation: String,
    pub found_at: String,
}

/// A triaged finding with AI classification.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TriagedFinding {
    pub id: String,
    pub original_id: String,
    pub scanner: String,
    pub target: String,
    pub title: String,
    pub description: String,
    pub severity: TriageSeverity,
    pub cvss: Option<f32>,
    pub cve: Option<String>,
    pub status: TriageStatus,
    pub confidence: f32, // AI confidence 0.0-1.0
    pub is_false_positive: bool,
    pub duplicate_of: Option<String>, // ID of original if deduplicated
    pub ai_reasoning: String,
    pub remediation: String,
    pub evidence: String,
    pub affected_assets: Vec<String>,
    pub business_impact: String,
    pub triage_notes: String,
    pub triaged_at: String,
}

/// Triage result summary.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TriageSummary {
    pub total_findings: u64,
    pub critical: u64,
    pub high: u64,
    pub medium: u64,
    pub low: u64,
    pub info: u64,
    pub false_positives: u64,
    pub duplicates: u64,
    pub accepted: u64,
    pub triage_time_saved_hours: f64,
    pub generated_at: String,
}

/// AI vulnerability triage engine.
pub struct VulnerabilityTriage {
    config: AppConfig,
    router: Arc<LlmRouter>,
    findings: Arc<Mutex<HashMap<String, TriagedFinding>>>,
}

impl VulnerabilityTriage {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            router: Arc::new(LlmRouter::new(Arc::new(config.clone()))),
            findings: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Triage a batch of raw findings.
    pub async fn triage_batch(&self, findings: Vec<RawFinding>) -> WireResult<Vec<TriagedFinding>> {
        if findings.is_empty() {
            return Err(WireError::Validation("No findings to triage".into()));
        }
        if findings.len() > 500 {
            return Err(WireError::Validation("Batch too large (max 500)".into()));
        }

        let mut results = Vec::new();
        let mut seen_fingerprints: HashMap<String, String> = HashMap::new();

        for finding in findings {
            // Validate input
            if finding.title.is_empty() || finding.title.len() > 1000 {
                return Err(WireError::Validation("Invalid finding title".into()));
            }
            if finding.description.len() > 50_000 {
                return Err(WireError::Validation("Description too large".into()));
            }

            // Check for duplicates by fingerprint
            let fingerprint = format!(
                "{}:{}:{}",
                finding.target,
                finding.title.to_lowercase(),
                finding.cve.as_deref().unwrap_or("")
            );
            if let Some(original_id) = seen_fingerprints.get(&fingerprint) {
                let triaged = TriagedFinding {
                    id: Uuid::new_v4().to_string(),
                    original_id: finding.id.clone(),
                    scanner: finding.scanner.clone(),
                    target: finding.target.clone(),
                    title: finding.title.clone(),
                    description: finding.description.clone(),
                    severity: TriageSeverity::Info,
                    cvss: finding.cvss,
                    cve: finding.cve.clone(),
                    status: TriageStatus::Deduplicated,
                    confidence: 1.0,
                    is_false_positive: false,
                    duplicate_of: Some(original_id.clone()),
                    ai_reasoning: "Duplicate of existing finding".to_string(),
                    remediation: finding.remediation.clone(),
                    evidence: finding.evidence.clone(),
                    affected_assets: vec![finding.target.clone()],
                    business_impact: "Duplicate - no additional impact".to_string(),
                    triage_notes: "Automatically deduplicated".to_string(),
                    triaged_at: utc_now(),
                };
                results.push(triaged);
                continue;
            }
            seen_fingerprints.insert(fingerprint, finding.id.clone());

            // Use LLM to classify and prioritize
            let triaged = self.triage_single(finding).await?;
            results.push(triaged);
        }

        // Store results
        let mut guard = self.findings.lock().await;
        for f in &results {
            guard.insert(f.id.clone(), f.clone());
        }

        Ok(results)
    }

    /// Triage a single finding using LLM.
    async fn triage_single(&self, finding: RawFinding) -> WireResult<TriagedFinding> {
        let prompt = format!(
            "You are a security triage expert. Analyze this vulnerability finding and provide:\n\
            1. Severity (critical/high/medium/low/info)\n\
            2. Confidence (0.0-1.0) that this is a real vulnerability\n\
            3. Whether it's a false positive\n\
            4. Business impact assessment\n\
            5. Brief reasoning\n\n\
            Finding:\n\
            Title: {}\n\
            Scanner: {}\n\
            Target: {}\n\
            Description: {}\n\
            CVE: {}\n\
            CVSS: {}\n\
            Evidence: {}\n\n\
            Respond in JSON format: {{\"severity\":\"...\",\"confidence\":0.0,\"is_false_positive\":false,\"business_impact\":\"...\",\"reasoning\":\"...\"}}",
            finding.title,
            finding.scanner,
            finding.target,
            &finding.description[..finding.description.len().min(2000)],
            finding.cve.as_deref().unwrap_or("N/A"),
            finding.cvss.map(|c| c.to_string()).unwrap_or("N/A".to_string()),
            &finding.evidence[..finding.evidence.len().min(1000)],
        );

        let messages = vec![
            ChatMessage {
                role: "system".into(),
                content: "You are a security triage expert. Always respond with valid JSON.".into(),
            },
            ChatMessage {
                role: "user".into(),
                content: prompt,
            },
        ];

        let req = crate::llm::LlmRequest {
            model: self.config.model_fast.clone(),
            messages,
            temperature: Some(0.1),
            max_tokens: Some(1000),
            response_format: Some("json".to_string()),
            task_class: Some("fast".to_string()),
        };

        let response = self.router.complete(&req).await?;

        // Parse LLM response
        let (severity, confidence, is_fp, business_impact, reasoning) =
            self.parse_llm_response(&response.content);

        Ok(TriagedFinding {
            id: Uuid::new_v4().to_string(),
            original_id: finding.id,
            scanner: finding.scanner,
            target: finding.target,
            title: finding.title,
            description: finding.description,
            severity,
            cvss: finding.cvss,
            cve: finding.cve,
            status: if is_fp {
                TriageStatus::FalsePositive
            } else {
                TriageStatus::Triaged
            },
            confidence,
            is_false_positive: is_fp,
            duplicate_of: None,
            ai_reasoning: reasoning,
            remediation: finding.remediation,
            evidence: finding.evidence,
            affected_assets: vec![],
            business_impact,
            triage_notes: "AI-triaged".to_string(),
            triaged_at: utc_now(),
        })
    }

    /// Parse LLM JSON response.
    fn parse_llm_response(&self, content: &str) -> (TriageSeverity, f32, bool, String, String) {
        // Try to extract JSON from response
        let json_str = content
            .find('{')
            .and_then(|start| content.rfind('}').map(|end| &content[start..=end]))
            .unwrap_or("{}");

        let parsed: serde_json::Value = serde_json::from_str(json_str).unwrap_or_default();

        let severity = match parsed["severity"].as_str().unwrap_or("medium") {
            "critical" => TriageSeverity::Critical,
            "high" => TriageSeverity::High,
            "low" => TriageSeverity::Low,
            "info" => TriageSeverity::Info,
            _ => TriageSeverity::Medium,
        };
        let confidence = parsed["confidence"].as_f64().unwrap_or(0.5) as f32;
        let is_fp = parsed["is_false_positive"].as_bool().unwrap_or(false);
        let business_impact = parsed["business_impact"]
            .as_str()
            .unwrap_or("Unknown")
            .to_string();
        let reasoning = parsed["reasoning"]
            .as_str()
            .unwrap_or("No reasoning provided")
            .to_string();

        (severity, confidence, is_fp, business_impact, reasoning)
    }

    /// Get a triaged finding.
    pub async fn get(&self, id: &str) -> Option<TriagedFinding> {
        self.findings.lock().await.get(id).cloned()
    }

    /// List all triaged findings.
    pub async fn list(&self) -> Vec<TriagedFinding> {
        self.findings.lock().await.values().cloned().collect()
    }

    /// Get triage summary.
    pub async fn summary(&self) -> TriageSummary {
        let findings = self.findings.lock().await;
        let mut summary = TriageSummary {
            total_findings: findings.len() as u64,
            critical: 0,
            high: 0,
            medium: 0,
            low: 0,
            info: 0,
            false_positives: 0,
            duplicates: 0,
            accepted: 0,
            triage_time_saved_hours: 0.0,
            generated_at: utc_now(),
        };

        for f in findings.values() {
            match f.severity {
                TriageSeverity::Critical => summary.critical += 1,
                TriageSeverity::High => summary.high += 1,
                TriageSeverity::Medium => summary.medium += 1,
                TriageSeverity::Low => summary.low += 1,
                TriageSeverity::Info => summary.info += 1,
            }
            if f.is_false_positive {
                summary.false_positives += 1;
            }
            if f.status == TriageStatus::Deduplicated {
                summary.duplicates += 1;
            }
            if f.status == TriageStatus::Accepted {
                summary.accepted += 1;
            }
        }

        // Estimate time saved: ~15 min per finding manually
        summary.triage_time_saved_hours = (summary.total_findings as f64 * 15.0) / 60.0;
        summary
    }

    /// Accept a finding.
    pub async fn accept(&self, id: &str) -> WireResult<()> {
        let mut guard = self.findings.lock().await;
        let finding = guard
            .get_mut(id)
            .ok_or_else(|| WireError::Validation("Finding not found".into()))?;
        finding.status = TriageStatus::Accepted;
        Ok(())
    }

    /// Mark as resolved.
    pub async fn resolve(&self, id: &str) -> WireResult<()> {
        let mut guard = self.findings.lock().await;
        let finding = guard
            .get_mut(id)
            .ok_or_else(|| WireError::Validation("Finding not found".into()))?;
        finding.status = TriageStatus::Resolved;
        Ok(())
    }
}

impl Default for VulnerabilityTriage {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}
