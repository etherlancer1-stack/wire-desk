//! Autonomous code generation with repository understanding.
//!
//! - Reads a codebase structure and produces a context summary.
//! - Generates code from natural-language descriptions.
//! - Generates documentation from code structure.
//! (roadmap tasks #5, #71, #75)
#![allow(clippy::doc_lazy_continuation)]

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::llm::{ChatMessage, LlmRequest, LlmResponse, LlmRouter};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// A file in a repository.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoFile {
    pub path: String,
    pub language: String,
    pub size_bytes: u64,
    pub summary: String,
}

/// A repository understanding snapshot.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoContext {
    pub id: String,
    pub repo: String,
    pub files: Vec<RepoFile>,
    pub languages: Vec<String>,
    pub architecture_summary: String,
    pub entry_points: Vec<String>,
    pub created_at: String,
}

/// A code generation request/result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CodeGenResult {
    pub id: String,
    pub description: String,
    pub language: String,
    pub code: String,
    pub explanation: String,
    pub tokens_used: u32,
    pub cost_usd: f64,
    pub created_at: String,
}

/// A generated documentation entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocEntry {
    pub file: String,
    pub symbol: String,
    pub kind: String, // "function" | "struct" | "module" | "class"
    pub doc: String,
    pub params: Vec<String>,
}

pub struct CodeGenEngine {
    config: AppConfig,
    router: Arc<LlmRouter>,
    contexts: Arc<Mutex<HashMap<String, RepoContext>>>,
}

impl CodeGenEngine {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            router: Arc::new(LlmRouter::new(Arc::new(config.clone()))),
            contexts: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Build a repository context from a file list.
    pub async fn index_repo(&self, repo: &str, files: Vec<RepoFile>) -> WireResult<RepoContext> {
        if repo.is_empty() {
            return Err(WireError::Validation("repo name required".into()));
        }
        if files.len() > 10_000 {
            return Err(WireError::Validation("too many files (max 10000)".into()));
        }
        let mut languages: Vec<String> = files
            .iter()
            .map(|f| f.language.clone())
            .filter(|l| !l.is_empty())
            .collect();
        languages.sort();
        languages.dedup();

        let entry_points: Vec<String> = files
            .iter()
            .filter(|f| {
                let p = f.path.to_lowercase();
                p.contains("main")
                    || p.contains("index")
                    || p.contains("lib.rs")
                    || p.contains("app.")
            })
            .map(|f| f.path.clone())
            .take(20)
            .collect();

        let architecture_summary = format!(
            "Repository '{}' contains {} files across {} languages: {}. Entry points: {}.",
            repo,
            files.len(),
            languages.len(),
            languages.join(", "),
            if entry_points.is_empty() {
                "none detected".to_string()
            } else {
                entry_points.join(", ")
            }
        );

        let ctx = RepoContext {
            id: Uuid::new_v4().to_string(),
            repo: repo.to_string(),
            files,
            languages,
            architecture_summary,
            entry_points,
            created_at: utc_now(),
        };
        self.contexts
            .lock()
            .await
            .insert(ctx.id.clone(), ctx.clone());
        Ok(ctx)
    }

    /// Generate code from a natural-language description, optionally grounded
    /// in a repository context.
    pub async fn generate(
        &self,
        description: &str,
        language: &str,
        context_id: Option<&str>,
    ) -> WireResult<CodeGenResult> {
        if description.is_empty() || description.len() > 20_000 {
            return Err(WireError::Validation("invalid description".into()));
        }
        if language.is_empty() {
            return Err(WireError::Validation("language required".into()));
        }

        let context_str = match context_id {
            Some(id) => self
                .contexts
                .lock()
                .await
                .get(id)
                .map(|c| c.architecture_summary.clone())
                .unwrap_or_default(),
            None => String::new(),
        };

        let system = format!(
            "You are an expert {} developer. Generate clean, production-ready code. Include comments and error handling. Respond with a short explanation followed by the code in a fenced block.",
            language
        );
        let user = if context_str.is_empty() {
            description.to_string()
        } else {
            format!(
                "Repository context: {}\n\nTask: {}",
                context_str, description
            )
        };

        let req = LlmRequest {
            model: self.config.model_fast.clone(),
            messages: vec![
                ChatMessage {
                    role: "system".into(),
                    content: system,
                },
                ChatMessage {
                    role: "user".into(),
                    content: user,
                },
            ],
            temperature: Some(0.3),
            max_tokens: Some(4096),
            response_format: None,
            task_class: Some("code".to_string()),
        };
        let resp: LlmResponse = self.router.complete(&req).await?;
        let (explanation, code) = split_explanation(&resp.content);

        Ok(CodeGenResult {
            id: Uuid::new_v4().to_string(),
            description: description.to_string(),
            language: language.to_string(),
            code,
            explanation,
            tokens_used: resp.tokens_in + resp.tokens_out,
            cost_usd: resp.cost_usd,
            created_at: utc_now(),
        })
    }

    /// Generate documentation entries from a code structure.
    pub async fn generate_docs(
        &self,
        repo: &str,
        symbols: Vec<DocEntry>,
    ) -> WireResult<Vec<DocEntry>> {
        if repo.is_empty() {
            return Err(WireError::Validation("repo required".into()));
        }
        // Enrich each entry with a generated doc when missing.
        let mut out = Vec::new();
        for mut s in symbols {
            if s.doc.is_empty() {
                s.doc = format!("{} `{}` in {}", s.kind, s.symbol, s.file);
            }
            out.push(s);
        }
        Ok(out)
    }

    pub async fn get_context(&self, id: &str) -> Option<RepoContext> {
        self.contexts.lock().await.get(id).cloned()
    }

    pub async fn list_contexts(&self) -> Vec<RepoContext> {
        self.contexts.lock().await.values().cloned().collect()
    }
}

impl Default for CodeGenEngine {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

/// Split an LLM response into (explanation, code).
fn split_explanation(content: &str) -> (String, String) {
    if let Some(start) = content.find("```") {
        let after = &content[start + 3..];
        let (lang_line, rest) = match after.find('\n') {
            Some(nl) => (&after[..nl], &after[nl + 1..]),
            None => ("", after),
        };
        let _ = lang_line; // language tag, unused
        if let Some(end) = rest.find("```") {
            let code = rest[..end].trim().to_string();
            let explanation = content[..start].trim().to_string();
            return (explanation, code);
        }
        return (content[..start].trim().to_string(), rest.trim().to_string());
    }
    (String::new(), content.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_code_block() {
        let (exp, code) = split_explanation("Here is code:\n```rust\nfn main() {}\n```");
        assert!(exp.contains("Here is code"));
        assert_eq!(code, "fn main() {}");
    }

    #[tokio::test]
    async fn index_repo_detects_languages() {
        let e = CodeGenEngine::default();
        let ctx = e
            .index_repo(
                "demo",
                vec![
                    RepoFile {
                        path: "src/main.rs".into(),
                        language: "rust".into(),
                        size_bytes: 100,
                        summary: String::new(),
                    },
                    RepoFile {
                        path: "web/app.js".into(),
                        language: "javascript".into(),
                        size_bytes: 200,
                        summary: String::new(),
                    },
                ],
            )
            .await
            .unwrap();
        assert_eq!(
            ctx.languages,
            vec!["javascript".to_string(), "rust".to_string()]
        );
        assert!(ctx.entry_points.contains(&"src/main.rs".to_string()));
    }
}
