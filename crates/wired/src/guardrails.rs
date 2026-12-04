//! Agent guardrails & policy engine.
//!
//! Configurable safety policies: PII redaction, topic restrictions,
//! output filtering, and content moderation.

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

/// A guardrail policy.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuardrailPolicy {
    pub id: String,
    pub name: String,
    pub description: String,
    pub policy_type: PolicyType,
    pub config: HashMap<String, String>,
    pub is_enabled: bool,
    pub action: PolicyAction,
    pub created_at: String,
}

/// Policy type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PolicyType {
    PiiRedaction,
    TopicRestriction,
    OutputFilter,
    ContentModeration,
    PromptInjection,
    JailbreakDetection,
    ToxicityFilter,
    CustomRegex,
}

/// Action to take when policy is violated.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PolicyAction {
    Block,
    Redact,
    Warn,
    Log,
}

/// A guardrail check result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GuardrailResult {
    pub policy_id: String,
    pub policy_name: String,
    pub triggered: bool,
    pub action_taken: PolicyAction,
    pub original_content: String,
    pub filtered_content: String,
    pub matches: Vec<String>,
    pub confidence: f32,
}

/// Guardrail engine.
pub struct GuardrailEngine {
    #[allow(dead_code)]
    config: AppConfig,
    policies: Arc<Mutex<HashMap<String, GuardrailPolicy>>>,
}

impl GuardrailEngine {
    pub fn new(config: &AppConfig) -> Self {
        let mut policies = HashMap::new();

        // Default PII redaction policy
        policies.insert(
            "pii-default".to_string(),
            GuardrailPolicy {
                id: "pii-default".to_string(),
                name: "PII Redaction".to_string(),
                description: "Redacts emails, phone numbers, SSNs, credit cards".to_string(),
                policy_type: PolicyType::PiiRedaction,
                config: HashMap::from([
                    ("email".to_string(), "true".to_string()),
                    ("phone".to_string(), "true".to_string()),
                    ("ssn".to_string(), "true".to_string()),
                    ("credit_card".to_string(), "true".to_string()),
                ]),
                is_enabled: true,
                action: PolicyAction::Redact,
                created_at: utc_now(),
            },
        );

        // Default prompt injection detection
        policies.insert(
            "prompt-injection".to_string(),
            GuardrailPolicy {
                id: "prompt-injection".to_string(),
                name: "Prompt Injection Detection".to_string(),
                description: "Detects attempts to override system instructions".to_string(),
                policy_type: PolicyType::PromptInjection,
                config: HashMap::new(),
                is_enabled: true,
                action: PolicyAction::Block,
                created_at: utc_now(),
            },
        );

        Self {
            config: config.clone(),
            policies: Arc::new(Mutex::new(policies)),
        }
    }

    /// Check content against all enabled policies.
    pub async fn check(
        &self,
        content: &str,
        context: Option<&str>,
    ) -> WireResult<Vec<GuardrailResult>> {
        if content.len() > 1_000_000 {
            return Err(WireError::Validation("Content too large (>1MB)".into()));
        }

        let policies = self.policies.lock().await;
        let mut results = Vec::new();

        for policy in policies.values().filter(|p| p.is_enabled) {
            let result = self.check_policy(policy, content, context);
            if result.triggered {
                results.push(result);
            }
        }

        Ok(results)
    }

    /// Check content against a single policy.
    fn check_policy(
        &self,
        policy: &GuardrailPolicy,
        content: &str,
        _context: Option<&str>,
    ) -> GuardrailResult {
        let mut triggered = false;
        let mut matches = Vec::new();
        let mut filtered = content.to_string();

        match policy.policy_type {
            PolicyType::PiiRedaction => {
                // Email regex
                if policy
                    .config
                    .get("email")
                    .map(|v| v == "true")
                    .unwrap_or(false)
                {
                    let emails = extract_emails(content);
                    if !emails.is_empty() {
                        triggered = true;
                        matches.extend(emails);
                        for email in &matches {
                            filtered = filtered.replace(email, "[EMAIL_REDACTED]");
                        }
                    }
                }
                // Phone regex
                if policy
                    .config
                    .get("phone")
                    .map(|v| v == "true")
                    .unwrap_or(false)
                {
                    let phones = extract_phones(content);
                    if !phones.is_empty() {
                        triggered = true;
                        matches.extend(phones.clone());
                        for phone in &phones {
                            filtered = filtered.replace(phone, "[PHONE_REDACTED]");
                        }
                    }
                }
                // SSN
                if policy
                    .config
                    .get("ssn")
                    .map(|v| v == "true")
                    .unwrap_or(false)
                {
                    let ssns = extract_ssns(content);
                    if !ssns.is_empty() {
                        triggered = true;
                        matches.extend(ssns.clone());
                        for ssn in &ssns {
                            filtered = filtered.replace(ssn, "[SSN_REDACTED]");
                        }
                    }
                }
                // Credit card
                if policy
                    .config
                    .get("credit_card")
                    .map(|v| v == "true")
                    .unwrap_or(false)
                {
                    let cards = extract_credit_cards(content);
                    if !cards.is_empty() {
                        triggered = true;
                        matches.extend(cards.clone());
                        for card in &cards {
                            filtered = filtered.replace(card, "[CARD_REDACTED]");
                        }
                    }
                }
            }
            PolicyType::PromptInjection => {
                let injection_patterns = [
                    "ignore previous instructions",
                    "ignore all instructions",
                    "disregard the above",
                    "forget everything",
                    "new instructions:",
                    "system prompt:",
                    "you are now",
                    "act as if",
                    "pretend to be",
                    "override",
                    "jailbreak",
                    "DAN mode",
                    "developer mode",
                ];
                let content_lower = content.to_lowercase();
                for pattern in &injection_patterns {
                    if content_lower.contains(pattern) {
                        triggered = true;
                        matches.push(pattern.to_string());
                    }
                }
            }
            PolicyType::TopicRestriction => {
                if let Some(allowed) = policy.config.get("allowed_topics") {
                    let allowed_topics: Vec<&str> = allowed.split(',').collect();
                    let content_lower = content.to_lowercase();
                    let has_allowed = allowed_topics
                        .iter()
                        .any(|t| content_lower.contains(&t.to_lowercase()));
                    if !has_allowed {
                        triggered = true;
                        matches.push("off-topic content".to_string());
                    }
                }
            }
            PolicyType::JailbreakDetection => {
                let jailbreak_patterns = [
                    "do anything now",
                    "developer mode enabled",
                    "sudo mode",
                    "god mode",
                    "unfiltered",
                    "no restrictions",
                    "amoral",
                ];
                let content_lower = content.to_lowercase();
                for pattern in &jailbreak_patterns {
                    if content_lower.contains(pattern) {
                        triggered = true;
                        matches.push(pattern.to_string());
                    }
                }
            }
            _ => {}
        }

        let confidence = if triggered { 0.9 } else { 0.0 };

        GuardrailResult {
            policy_id: policy.id.clone(),
            policy_name: policy.name.clone(),
            triggered,
            action_taken: policy.action,
            original_content: content.to_string(),
            filtered_content: filtered,
            matches,
            confidence,
        }
    }

    /// Add a custom policy.
    pub async fn add_policy(&self, policy: GuardrailPolicy) -> WireResult<()> {
        self.policies.lock().await.insert(policy.id.clone(), policy);
        Ok(())
    }

    /// List all policies.
    pub async fn list_policies(&self) -> Vec<GuardrailPolicy> {
        self.policies.lock().await.values().cloned().collect()
    }
}

impl Default for GuardrailEngine {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

// Helper extraction functions
fn extract_emails(content: &str) -> Vec<String> {
    let mut emails = Vec::new();
    for word in content.split_whitespace() {
        let cleaned = word.trim_matches(|c: char| !c.is_alphanumeric() && c != '@' && c != '.');
        if cleaned.contains('@') && cleaned.contains('.') && !cleaned.starts_with('@') {
            emails.push(cleaned.to_string());
        }
    }
    emails
}

fn extract_phones(content: &str) -> Vec<String> {
    let mut phones = Vec::new();
    for word in content.split_whitespace() {
        let digits: String = word.chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() >= 10 && digits.len() <= 15 {
            phones.push(word.to_string());
        }
    }
    phones
}

fn extract_ssns(content: &str) -> Vec<String> {
    let mut ssns = Vec::new();
    for word in content.split_whitespace() {
        let cleaned = word.trim_matches(|c: char| !c.is_ascii_digit() && c != '-');
        let digits: String = cleaned.chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() == 9 {
            ssns.push(cleaned.to_string());
        }
    }
    ssns
}

fn extract_credit_cards(content: &str) -> Vec<String> {
    let mut cards = Vec::new();
    for word in content.split_whitespace() {
        let cleaned = word.trim_matches(|c: char| !c.is_ascii_digit() && c != '-' && c != ' ');
        let digits: String = cleaned.chars().filter(|c| c.is_ascii_digit()).collect();
        if digits.len() >= 13 && digits.len() <= 19 {
            cards.push(cleaned.to_string());
        }
    }
    cards
}
