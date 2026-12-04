//! Prompt lab: versioning, A/B testing, JSON schema validation, mock provider.
//!
//! - Prompt versioning with immutable revisions.
//! - A/B testing of prompt variants with quality measurement.
//! - JSON Schema validation for agent inputs/outputs.
//! - Deterministic mock provider for offline development.
//! (roadmap tasks #67, #69, #70)
#![allow(clippy::doc_lazy_continuation)]

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Prompt Versioning & A/B Testing (task #67)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptRevision {
    pub id: String,
    pub prompt_id: String,
    pub version: u32,
    pub template: String,
    pub model: Option<String>,
    pub params: HashMap<String, String>,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PromptVariant {
    pub id: String,
    pub experiment_id: String,
    pub revision_id: String,
    pub name: String, // "A" | "B" | ...
    pub weight: f32,  // traffic split 0.0-1.0
    pub runs: u64,
    pub quality_sum: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExperimentResult {
    pub experiment_id: String,
    pub variants: Vec<VariantStats>,
    pub winner: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VariantStats {
    pub name: String,
    pub runs: u64,
    pub avg_quality: f32,
}

pub struct PromptLab {
    revisions: Arc<Mutex<HashMap<String, PromptRevision>>>,
    variants: Arc<Mutex<Vec<PromptVariant>>>,
}

impl PromptLab {
    pub fn new() -> Self {
        Self {
            revisions: Arc::new(Mutex::new(HashMap::new())),
            variants: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Commit a new prompt revision.
    pub async fn commit(
        &self,
        prompt_id: &str,
        template: &str,
        model: Option<&str>,
        note: &str,
    ) -> WireResult<PromptRevision> {
        if prompt_id.is_empty() || template.is_empty() {
            return Err(WireError::Validation(
                "prompt_id and template required".into(),
            ));
        }
        let next = {
            let map = self.revisions.lock().await;
            let mut v: Vec<&PromptRevision> =
                map.values().filter(|r| r.prompt_id == prompt_id).collect();
            v.sort_by_key(|r| r.version);
            v.last().map(|r| r.version + 1).unwrap_or(1)
        };
        let rev = PromptRevision {
            id: Uuid::new_v4().to_string(),
            prompt_id: prompt_id.to_string(),
            version: next,
            template: template.to_string(),
            model: model.map(String::from),
            params: HashMap::new(),
            note: note.to_string(),
            created_at: utc_now(),
        };
        self.revisions
            .lock()
            .await
            .insert(rev.id.clone(), rev.clone());
        Ok(rev)
    }

    /// Create an A/B experiment with two revisions.
    pub async fn create_experiment(
        &self,
        experiment_id: &str,
        revision_a: &str,
        revision_b: &str,
        split: f32,
    ) -> WireResult<Vec<PromptVariant>> {
        if experiment_id.is_empty() {
            return Err(WireError::Validation("experiment_id required".into()));
        }
        let split = split.clamp(0.0, 1.0);
        let a = PromptVariant {
            id: Uuid::new_v4().to_string(),
            experiment_id: experiment_id.to_string(),
            revision_id: revision_a.to_string(),
            name: "A".to_string(),
            weight: 1.0 - split,
            runs: 0,
            quality_sum: 0.0,
        };
        let b = PromptVariant {
            id: Uuid::new_v4().to_string(),
            experiment_id: experiment_id.to_string(),
            revision_id: revision_b.to_string(),
            name: "B".to_string(),
            weight: split,
            runs: 0,
            quality_sum: 0.0,
        };
        self.variants
            .lock()
            .await
            .extend(vec![a.clone(), b.clone()]);
        Ok(vec![a, b])
    }

    /// Pick a variant by weight for a request.
    pub async fn pick(&self, experiment_id: &str, roll: f32) -> Option<PromptVariant> {
        let variants = self.variants.lock().await;
        let exp: Vec<&PromptVariant> = variants
            .iter()
            .filter(|v| v.experiment_id == experiment_id)
            .collect();
        let total: f32 = exp.iter().map(|v| v.weight).sum();
        if total <= 0.0 {
            return exp.first().map(|v| (*v).clone());
        }
        let mut acc = 0.0;
        for v in &exp {
            acc += v.weight / total;
            if roll <= acc {
                return Some((*v).clone());
            }
        }
        exp.last().map(|v| (*v).clone())
    }

    /// Record a quality score for a variant.
    pub async fn record_quality(&self, variant_id: &str, quality: f32) -> WireResult<()> {
        let mut variants = self.variants.lock().await;
        let v = variants
            .iter_mut()
            .find(|v| v.id == variant_id)
            .ok_or_else(|| WireError::NotFound("variant not found".into()))?;
        v.runs += 1;
        v.quality_sum += quality.clamp(0.0, 1.0);
        Ok(())
    }

    /// Compute experiment results and the winner.
    pub async fn results(&self, experiment_id: &str) -> ExperimentResult {
        let variants = self.variants.lock().await;
        let stats: Vec<VariantStats> = variants
            .iter()
            .filter(|v| v.experiment_id == experiment_id)
            .map(|v| VariantStats {
                name: v.name.clone(),
                runs: v.runs,
                avg_quality: if v.runs > 0 {
                    v.quality_sum / v.runs as f32
                } else {
                    0.0
                },
            })
            .collect();
        let winner = stats
            .iter()
            .filter(|s| s.runs > 0)
            .max_by(|a, b| {
                a.avg_quality
                    .partial_cmp(&b.avg_quality)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .map(|s| s.name.clone());
        ExperimentResult {
            experiment_id: experiment_id.to_string(),
            variants: stats,
            winner,
        }
    }

    pub async fn revisions(&self, prompt_id: &str) -> Vec<PromptRevision> {
        let mut r: Vec<PromptRevision> = self
            .revisions
            .lock()
            .await
            .values()
            .filter(|r| r.prompt_id == prompt_id)
            .cloned()
            .collect();
        r.sort_by_key(|r| r.version);
        r
    }
}

impl Default for PromptLab {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// JSON Schema Validation (task #70)
// ============================================================

/// A minimal JSON schema for agent I/O.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonSchema {
    pub schema_type: String, // "object" | "array" | "string" | "number" | "boolean"
    pub properties: HashMap<String, SchemaProperty>,
    pub required: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SchemaProperty {
    pub schema_type: String,
    pub description: Option<String>,
    pub min_length: Option<usize>,
    pub max_length: Option<usize>,
}

/// Validate a JSON value against a schema. Returns list of violations.
pub fn validate(schema: &JsonSchema, value: &serde_json::Value) -> Vec<String> {
    let mut errors = Vec::new();
    match schema.schema_type.as_str() {
        "object" => {
            let obj = match value.as_object() {
                Some(o) => o,
                None => {
                    errors.push("expected object".to_string());
                    return errors;
                }
            };
            for req in &schema.required {
                if !obj.contains_key(req) {
                    errors.push(format!("missing required field '{}'", req));
                }
            }
            for (key, prop) in &schema.properties {
                if let Some(v) = obj.get(key) {
                    let ty = match prop.schema_type.as_str() {
                        "string" => v.is_string(),
                        "number" => v.is_number(),
                        "boolean" => v.is_boolean(),
                        "array" => v.is_array(),
                        "object" => v.is_object(),
                        _ => true,
                    };
                    if !ty {
                        errors.push(format!(
                            "field '{}' expected type {}",
                            key, prop.schema_type
                        ));
                    }
                    if prop.schema_type == "string" {
                        if let Some(s) = v.as_str() {
                            if let Some(min) = prop.min_length {
                                if s.len() < min {
                                    errors.push(format!("field '{}' shorter than {}", key, min));
                                }
                            }
                            if let Some(max) = prop.max_length {
                                if s.len() > max {
                                    errors.push(format!("field '{}' longer than {}", key, max));
                                }
                            }
                        }
                    }
                }
            }
        }
        "array" => {
            if !value.is_array() {
                errors.push("expected array".to_string());
            }
        }
        "string" => {
            if !value.is_string() {
                errors.push("expected string".to_string());
            }
        }
        "number" => {
            if !value.is_number() {
                errors.push("expected number".to_string());
            }
        }
        "boolean" if !value.is_boolean() => {
            errors.push("expected boolean".to_string());
        }
        _ => {}
    }
    errors
}

// ============================================================
// Mock Provider (task #69)
// ============================================================

/// Deterministic mock LLM response for offline development.
pub struct MockProvider {
    canned: Vec<String>,
}

impl MockProvider {
    pub fn new() -> Self {
        Self {
            canned: vec![
                "This is a deterministic mock response.".to_string(),
                "Mock provider: no network calls were made.".to_string(),
            ],
        }
    }

    /// Produce a deterministic response based on input hash.
    pub fn complete(&self, input: &str) -> MockResponse {
        let idx = (input.bytes().map(|b| b as usize).sum::<usize>()) % self.canned.len();
        MockResponse {
            content: self.canned[idx].clone(),
            tokens_in: input.split_whitespace().count() as u32,
            tokens_out: 8,
            cost_usd: 0.0,
            model: "mock".to_string(),
        }
    }
}

impl Default for MockProvider {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MockResponse {
    pub content: String,
    pub tokens_in: u32,
    pub tokens_out: u32,
    pub cost_usd: f64,
    pub model: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn prompt_versions_and_experiment() {
        let lab = PromptLab::new();
        let r1 = lab.commit("p1", "v1", None, "init").await.unwrap();
        let r2 = lab.commit("p1", "v2", None, "improve").await.unwrap();
        assert_eq!(r2.version, 2);
        assert_eq!(r1.version, 1);
        lab.create_experiment("exp1", &r1.id, &r2.id, 0.5)
            .await
            .unwrap();
        let v = lab.pick("exp1", 0.3).await.unwrap();
        lab.record_quality(&v.id, 0.9).await.unwrap();
        let res = lab.results("exp1").await;
        assert!(res.winner.is_some());
    }

    #[test]
    fn schema_validation() {
        let schema = JsonSchema {
            schema_type: "object".into(),
            properties: HashMap::from([(
                "name".to_string(),
                SchemaProperty {
                    schema_type: "string".into(),
                    description: None,
                    min_length: Some(2),
                    max_length: None,
                },
            )]),
            required: vec!["name".to_string()],
        };
        let good = serde_json::json!({ "name": "alice" });
        assert!(validate(&schema, &good).is_empty());
        let bad = serde_json::json!({ "name": "a" });
        assert!(!validate(&schema, &bad).is_empty());
    }

    #[test]
    fn mock_deterministic() {
        let m = MockProvider::new();
        let a = m.complete("hello world");
        let b = m.complete("hello world");
        assert_eq!(a.content, b.content);
        assert_eq!(a.cost_usd, 0.0);
    }
}
