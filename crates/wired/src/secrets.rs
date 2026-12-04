//! Secrets detection & rotation.
//!
//! Scans repositories for leaked secrets (API keys, tokens, passwords) using
//! entropy analysis and pattern matching, and tracks rotation lifecycle
//! (roadmap task #27).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// A detected secret.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecretFinding {
    pub id: String,
    pub repo: String,
    pub file: String,
    pub line: u32,
    pub secret_type: String, // "aws_key" | "github_token" | "private_key" | "generic"
    pub severity: String,    // "low" | "medium" | "high" | "critical"
    pub preview: String,     // redacted
    pub entropy: f32,
    pub is_verified: bool,
    pub status: String, // "open" | "rotated" | "revoked" | "false_positive"
    pub detected_at: String,
}

/// A secret rotation job.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RotationJob {
    pub id: String,
    pub finding_id: String,
    pub secret_type: String,
    pub status: String, // "pending" | "in_progress" | "completed" | "failed"
    pub requested_by: String,
    pub created_at: String,
    pub completed_at: Option<String>,
}

/// Secrets scanner.
pub struct SecretsScanner {
    findings: Arc<Mutex<Vec<SecretFinding>>>,
    rotations: Arc<Mutex<Vec<RotationJob>>>,
}

impl SecretsScanner {
    pub fn new() -> Self {
        Self {
            findings: Arc::new(Mutex::new(Vec::new())),
            rotations: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Scan a file's content for secrets.
    pub async fn scan(&self, repo: &str, file: &str, content: &str) -> Vec<SecretFinding> {
        let mut out = Vec::new();
        for (line_no, line) in content.lines().enumerate() {
            if let Some((secret_type, severity)) = classify_line(line) {
                let entropy = shannon_entropy(line);
                out.push(SecretFinding {
                    id: Uuid::new_v4().to_string(),
                    repo: repo.to_string(),
                    file: file.to_string(),
                    line: line_no as u32 + 1,
                    secret_type: secret_type.to_string(),
                    severity: severity.to_string(),
                    preview: redact(line),
                    entropy,
                    is_verified: false,
                    status: "open".to_string(),
                    detected_at: utc_now(),
                });
            }
        }
        self.findings.lock().await.extend(out.clone());
        out
    }

    /// Request rotation of a detected secret.
    pub async fn request_rotation(
        &self,
        finding_id: &str,
        requested_by: &str,
    ) -> WireResult<RotationJob> {
        let exists = self
            .findings
            .lock()
            .await
            .iter()
            .any(|f| f.id == finding_id);
        if !exists {
            return Err(WireError::NotFound("finding not found".into()));
        }
        let job = RotationJob {
            id: Uuid::new_v4().to_string(),
            finding_id: finding_id.to_string(),
            secret_type: self
                .findings
                .lock()
                .await
                .iter()
                .find(|f| f.id == finding_id)
                .map(|f| f.secret_type.clone())
                .unwrap_or_default(),
            status: "pending".to_string(),
            requested_by: requested_by.to_string(),
            created_at: utc_now(),
            completed_at: None,
        };
        self.rotations.lock().await.push(job.clone());
        Ok(job)
    }

    /// Mark a rotation complete.
    pub async fn complete_rotation(&self, job_id: &str) -> WireResult<RotationJob> {
        let (result, finding_id) = {
            let mut rotations = self.rotations.lock().await;
            let job = rotations
                .iter_mut()
                .find(|j| j.id == job_id)
                .ok_or_else(|| WireError::NotFound("job not found".into()))?;
            job.status = "completed".to_string();
            job.completed_at = Some(utc_now());
            (job.clone(), job.finding_id.clone())
        };
        // Update the finding status.
        if let Some(f) = self
            .findings
            .lock()
            .await
            .iter_mut()
            .find(|f| f.id == finding_id)
        {
            f.status = "rotated".to_string();
        }
        Ok(result)
    }

    pub async fn findings(&self, status: Option<&str>) -> Vec<SecretFinding> {
        self.findings
            .lock()
            .await
            .iter()
            .filter(|f| status.map(|s| f.status == s).unwrap_or(true))
            .cloned()
            .collect()
    }

    pub async fn rotations(&self) -> Vec<RotationJob> {
        self.rotations.lock().await.clone()
    }
}

impl Default for SecretsScanner {
    fn default() -> Self {
        Self::new()
    }
}

/// Classify a line, returning (type, severity) if it looks like a secret.
fn classify_line(line: &str) -> Option<(&'static str, &'static str)> {
    let l = line.to_lowercase();
    if l.contains("aws_secret_access_key")
        || (l.contains("aws") && l.contains("key") && l.contains("="))
    {
        return Some(("aws_key", "critical"));
    }
    if l.contains("ghp_") || l.contains("github_token") || l.contains("gho_") {
        return Some(("github_token", "high"));
    }
    if l.contains("-----begin") && l.contains("private key") {
        return Some(("private_key", "critical"));
    }
    if (l.contains("password")
        || l.contains("passwd")
        || l.contains("secret")
        || l.contains("api_key")
        || l.contains("token"))
        && l.contains("=")
        && l.len() > 12
    {
        return Some(("generic", "medium"));
    }
    None
}

/// Shannon entropy of a string (bits per char).
fn shannon_entropy(s: &str) -> f32 {
    let mut counts: HashMap<char, u32> = HashMap::new();
    for c in s.chars() {
        *counts.entry(c).or_insert(0) += 1;
    }
    let len = s.chars().count() as f32;
    if len == 0.0 {
        return 0.0;
    }
    -counts
        .values()
        .map(|&c| {
            let p = c as f32 / len;
            p * p.log2()
        })
        .sum::<f32>()
}

/// Redact a line for safe preview.
fn redact(line: &str) -> String {
    let mut out = String::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '=' {
            out.push('=');
            for _ in chars.by_ref() {
                out.push('*');
            }
            break;
        } else {
            out.push(c);
        }
    }
    if out.len() > 80 {
        out.truncate(80);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn detects_aws_key() {
        let s = SecretsScanner::new();
        let content = "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nnormal line";
        let found = s.scan("repo", "config.txt", content).await;
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].secret_type, "aws_key");
        assert!(found[0].preview.contains('*'));
    }

    #[tokio::test]
    async fn rotation_flow() {
        let s = SecretsScanner::new();
        let found = s.scan("repo", "f", "password = hunter2secretvalue").await;
        assert_eq!(found.len(), 1);
        let job = s.request_rotation(&found[0].id, "alice").await.unwrap();
        assert_eq!(job.status, "pending");
        s.complete_rotation(&job.id).await.unwrap();
        let findings = s.findings(Some("rotated")).await;
        assert_eq!(findings.len(), 1);
    }
}
