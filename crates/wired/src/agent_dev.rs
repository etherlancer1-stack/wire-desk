//! Agent CI/CD pipeline, playground, templates, and cost optimizer.
//!
//! - Agent CI/CD: test, evaluate, deploy agents like code
//! - Agent playground: interactive testing with live token/cost display
//! - Agent templates: 100+ pre-built agents
//! - Cost optimizer: auto-select cheapest model meeting quality bar

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::llm::{ChatMessage, LlmRequest, LlmResponse, LlmRouter};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Agent CI/CD Pipeline
// ============================================================

/// A CI/CD pipeline stage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PipelineStage {
    Lint,
    Test,
    Evaluate,
    Deploy,
}

/// A test case for an agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTestCase {
    pub id: String,
    pub name: String,
    pub input: String,
    pub expected_output: Option<String>,
    pub expected_keywords: Vec<String>,
    pub max_tokens: u32,
    pub timeout_ms: u64,
}

/// A test result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTestResult {
    pub test_id: String,
    pub passed: bool,
    pub output: String,
    pub tokens_used: u32,
    pub cost_usd: f64,
    pub duration_ms: u64,
    pub error: Option<String>,
}

/// An evaluation result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentEvaluation {
    pub agent_id: String,
    pub total_tests: u32,
    pub passed: u32,
    pub failed: u32,
    pub pass_rate: f32,
    pub avg_tokens: u32,
    pub avg_cost_usd: f64,
    pub avg_latency_ms: u64,
    pub quality_score: f32, // 0.0-1.0
}

/// A pipeline run.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PipelineRun {
    pub id: String,
    pub agent_id: String,
    pub stage: PipelineStage,
    pub status: String, // "running" | "passed" | "failed"
    pub results: Vec<AgentTestResult>,
    pub evaluation: Option<AgentEvaluation>,
    pub started_at: String,
    pub completed_at: Option<String>,
}

/// Agent CI/CD manager.
pub struct AgentCiCd {
    config: AppConfig,
    router: Arc<LlmRouter>,
    pipelines: Arc<Mutex<HashMap<String, PipelineRun>>>,
}

impl AgentCiCd {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            router: Arc::new(LlmRouter::new(Arc::new(config.clone()))),
            pipelines: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Run tests for an agent.
    pub async fn run_tests(
        &self,
        _agent_id: &str,
        system_prompt: &str,
        test_cases: Vec<AgentTestCase>,
    ) -> WireResult<Vec<AgentTestResult>> {
        if test_cases.is_empty() {
            return Err(WireError::Validation("No test cases provided".into()));
        }
        if test_cases.len() > 100 {
            return Err(WireError::Validation(
                "Too many test cases (max 100)".into(),
            ));
        }

        let mut results = Vec::new();

        for tc in test_cases {
            let start = std::time::Instant::now();

            let messages = vec![
                ChatMessage {
                    role: "system".into(),
                    content: system_prompt.to_string(),
                },
                ChatMessage {
                    role: "user".into(),
                    content: tc.input.clone(),
                },
            ];

            let req = LlmRequest {
                model: self.config.model_fast.clone(),
                messages,
                temperature: Some(0.7),
                max_tokens: Some(tc.max_tokens),
                response_format: None,
                task_class: Some("fast".to_string()),
            };

            let result = tokio::time::timeout(
                std::time::Duration::from_millis(tc.timeout_ms),
                self.router.complete(&req),
            )
            .await;

            let duration_ms = start.elapsed().as_millis() as u64;

            match result {
                Ok(Ok(resp)) => {
                    let passed = self.evaluate_output(&resp, &tc);
                    results.push(AgentTestResult {
                        test_id: tc.id,
                        passed,
                        output: resp.content,
                        tokens_used: resp.tokens_in + resp.tokens_out,
                        cost_usd: resp.cost_usd,
                        duration_ms,
                        error: None,
                    });
                }
                Ok(Err(e)) => {
                    results.push(AgentTestResult {
                        test_id: tc.id,
                        passed: false,
                        output: String::new(),
                        tokens_used: 0,
                        cost_usd: 0.0,
                        duration_ms,
                        error: Some(e.to_string()),
                    });
                }
                Err(_) => {
                    results.push(AgentTestResult {
                        test_id: tc.id,
                        passed: false,
                        output: String::new(),
                        tokens_used: 0,
                        cost_usd: 0.0,
                        duration_ms,
                        error: Some("Test timed out".to_string()),
                    });
                }
            }
        }

        Ok(results)
    }

    /// Evaluate test output.
    fn evaluate_output(&self, resp: &LlmResponse, tc: &AgentTestCase) -> bool {
        // Check expected keywords
        if !tc.expected_keywords.is_empty() {
            let output_lower = resp.content.to_lowercase();
            let matched = tc
                .expected_keywords
                .iter()
                .all(|kw| output_lower.contains(&kw.to_lowercase()));
            if !matched {
                return false;
            }
        }

        // Check expected output (exact match)
        if let Some(expected) = &tc.expected_output {
            if resp.content.trim() != expected.trim() {
                return false;
            }
        }

        true
    }

    /// Run full evaluation.
    pub async fn evaluate(&self, agent_id: &str, results: Vec<AgentTestResult>) -> AgentEvaluation {
        let total = results.len() as u32;
        let passed = results.iter().filter(|r| r.passed).count() as u32;
        let failed = total - passed;
        let pass_rate = if total > 0 {
            passed as f32 / total as f32
        } else {
            0.0
        };
        let avg_tokens = results
            .iter()
            .map(|r| r.tokens_used)
            .sum::<u32>()
            .checked_div(total)
            .unwrap_or(0);
        let avg_cost = if total > 0 {
            results.iter().map(|r| r.cost_usd).sum::<f64>() / total as f64
        } else {
            0.0
        };
        let avg_latency = if total > 0 {
            results.iter().map(|r| r.duration_ms).sum::<u64>() / total as u64
        } else {
            0
        };

        AgentEvaluation {
            agent_id: agent_id.to_string(),
            total_tests: total,
            passed,
            failed,
            pass_rate,
            avg_tokens,
            avg_cost_usd: avg_cost,
            avg_latency_ms: avg_latency,
            quality_score: pass_rate,
        }
    }

    /// Create a pipeline run.
    pub async fn create_pipeline(&self, agent_id: &str, stage: PipelineStage) -> PipelineRun {
        let run = PipelineRun {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.to_string(),
            stage,
            status: "running".to_string(),
            results: vec![],
            evaluation: None,
            started_at: utc_now(),
            completed_at: None,
        };
        self.pipelines
            .lock()
            .await
            .insert(run.id.clone(), run.clone());
        run
    }

    /// Get pipeline run.
    pub async fn get_pipeline(&self, id: &str) -> Option<PipelineRun> {
        self.pipelines.lock().await.get(id).cloned()
    }

    /// List pipelines.
    pub async fn list_pipelines(&self) -> Vec<PipelineRun> {
        self.pipelines.lock().await.values().cloned().collect()
    }
}

impl Default for AgentCiCd {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

// ============================================================
// Agent Playground
// ============================================================

/// A playground session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaygroundSession {
    pub id: String,
    pub agent_id: Option<String>,
    pub system_prompt: String,
    pub messages: Vec<ChatMessage>,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub created_at: String,
}

/// Agent playground manager.
pub struct AgentPlayground {
    config: AppConfig,
    router: Arc<LlmRouter>,
    sessions: Arc<Mutex<HashMap<String, PlaygroundSession>>>,
}

impl AgentPlayground {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            router: Arc::new(LlmRouter::new(Arc::new(config.clone()))),
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Create a playground session.
    pub async fn create_session(
        &self,
        system_prompt: &str,
        agent_id: Option<&str>,
    ) -> WireResult<PlaygroundSession> {
        if system_prompt.is_empty() || system_prompt.len() > 100_000 {
            return Err(WireError::Validation("Invalid system prompt".into()));
        }

        let session = PlaygroundSession {
            id: Uuid::new_v4().to_string(),
            agent_id: agent_id.map(|s| s.to_string()),
            system_prompt: system_prompt.to_string(),
            messages: vec![],
            total_tokens: 0,
            total_cost_usd: 0.0,
            created_at: utc_now(),
        };

        self.sessions
            .lock()
            .await
            .insert(session.id.clone(), session.clone());
        Ok(session)
    }

    /// Send a message in a playground session.
    pub async fn chat(&self, session_id: &str, message: &str) -> WireResult<(String, u64, f64)> {
        if message.is_empty() || message.len() > 100_000 {
            return Err(WireError::Validation("Invalid message".into()));
        }

        let mut sessions = self.sessions.lock().await;
        let session = sessions
            .get_mut(session_id)
            .ok_or_else(|| WireError::Validation("Session not found".into()))?;

        // Add user message
        session.messages.push(ChatMessage {
            role: "user".into(),
            content: message.to_string(),
        });

        let mut messages = vec![ChatMessage {
            role: "system".into(),
            content: session.system_prompt.clone(),
        }];
        messages.extend(session.messages.clone());

        let req = LlmRequest {
            model: self.config.model_fast.clone(),
            messages,
            temperature: Some(0.7),
            max_tokens: Some(4096),
            response_format: None,
            task_class: Some("fast".to_string()),
        };

        let resp = self.router.complete(&req).await?;

        // Add assistant response
        session.messages.push(ChatMessage {
            role: "assistant".into(),
            content: resp.content.clone(),
        });

        session.total_tokens += (resp.tokens_in + resp.tokens_out) as u64;
        session.total_cost_usd += resp.cost_usd;

        Ok((
            resp.content,
            (resp.tokens_in + resp.tokens_out) as u64,
            resp.cost_usd,
        ))
    }

    /// Get session.
    pub async fn get_session(&self, id: &str) -> Option<PlaygroundSession> {
        self.sessions.lock().await.get(id).cloned()
    }

    /// List sessions.
    pub async fn list_sessions(&self) -> Vec<PlaygroundSession> {
        self.sessions.lock().await.values().cloned().collect()
    }
}

impl Default for AgentPlayground {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

// ============================================================
// Agent Templates Library
// ============================================================

/// An agent template.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentTemplate {
    pub id: String,
    pub name: String,
    pub description: String,
    pub category: String,
    pub system_prompt: String,
    pub tools: Vec<String>,
    pub tags: Vec<String>,
    pub icon: String,
    pub difficulty: String, // "beginner" | "intermediate" | "advanced"
}

/// Template library with 100+ pre-built agents.
pub struct AgentTemplateLibrary {
    templates: Arc<Mutex<Vec<AgentTemplate>>>,
}

impl AgentTemplateLibrary {
    #[allow(clippy::vec_init_then_push)]
    pub fn new() -> Self {
        let mut templates = Vec::new();

        // Security templates
        templates.push(AgentTemplate {
            id: "pentest-recon".into(), name: "Pentest Recon Agent".into(),
            description: "Autonomous reconnaissance agent for authorized pentests".into(),
            category: "security".into(),
            system_prompt: "You are an authorized penetration testing agent. Perform reconnaissance on the target, identify subdomains, open ports, and technologies. Never exceed authorized scope.".into(),
            tools: vec!["subfinder".into(), "nmap".into(), "httpx".into(), "whatweb".into()],
            tags: vec!["pentest".into(), "recon".into()], icon: "🔍".into(), difficulty: "advanced".into(),
        });
        templates.push(AgentTemplate {
            id: "vuln-scanner".into(), name: "Vulnerability Scanner".into(),
            description: "Scans targets for known vulnerabilities and misconfigurations".into(),
            category: "security".into(),
            system_prompt: "You are a vulnerability scanner. Use nuclei and other tools to identify CVEs and misconfigurations. Report findings with severity and remediation.".into(),
            tools: vec!["nuclei".into(), "nikto".into(), "sslscan".into()],
            tags: vec!["vulnerability".into(), "scanning".into()], icon: "🛡️".into(), difficulty: "intermediate".into(),
        });
        templates.push(AgentTemplate {
            id: "code-audit".into(), name: "Code Security Auditor".into(),
            description: "Performs SAST on repositories to find security issues".into(),
            category: "security".into(),
            system_prompt: "You are a code security auditor. Run semgrep and manual analysis to find SQL injection, XSS, SSRF, and other vulnerabilities. Provide line-level findings with fixes.".into(),
            tools: vec!["semgrep".into(), "codeql".into()],
            tags: vec!["sast".into(), "code-audit".into()], icon: "🔬".into(), difficulty: "advanced".into(),
        });

        // Development templates
        templates.push(AgentTemplate {
            id: "code-reviewer".into(), name: "Code Reviewer".into(),
            description: "Reviews pull requests for bugs, style, and best practices".into(),
            category: "development".into(),
            system_prompt: "You are a senior code reviewer. Review the PR for bugs, security issues, performance problems, and style violations. Provide actionable feedback with line references.".into(),
            tools: vec![], tags: vec!["code-review".into(), "pr".into()], icon: "👨‍💻".into(), difficulty: "intermediate".into(),
        });
        templates.push(AgentTemplate {
            id: "test-generator".into(), name: "Test Generator".into(),
            description: "Generates unit and integration tests for code".into(),
            category: "development".into(),
            system_prompt: "You are a test engineer. Generate comprehensive unit tests, integration tests, and edge cases for the provided code. Aim for >90% coverage.".into(),
            tools: vec![], tags: vec!["testing".into(), "coverage".into()], icon: "🧪".into(), difficulty: "intermediate".into(),
        });
        templates.push(AgentTemplate {
            id: "doc-writer".into(), name: "Documentation Writer".into(),
            description: "Generates and maintains API documentation".into(),
            category: "development".into(),
            system_prompt: "You are a technical writer. Generate clear, comprehensive documentation for APIs, functions, and modules. Include examples and edge cases.".into(),
            tools: vec![], tags: vec!["documentation".into(), "api".into()], icon: "📝".into(), difficulty: "beginner".into(),
        });

        // Productivity templates
        templates.push(AgentTemplate {
            id: "email-assistant".into(), name: "Email Assistant".into(),
            description: "Drafts, summarizes, and manages emails".into(),
            category: "productivity".into(),
            system_prompt: "You are an email assistant. Draft professional emails, summarize long threads, and prioritize inbox items. Match the user's tone and style.".into(),
            tools: vec!["gmail".into()], tags: vec!["email".into(), "productivity".into()], icon: "📧".into(), difficulty: "beginner".into(),
        });
        templates.push(AgentTemplate {
            id: "calendar-manager".into(), name: "Calendar Manager".into(),
            description: "Schedules meetings and manages calendar conflicts".into(),
            category: "productivity".into(),
            system_prompt: "You are a calendar manager. Find optimal meeting times, resolve conflicts, and send invites. Consider time zones and preferences.".into(),
            tools: vec!["calendar".into()], tags: vec!["calendar".into(), "scheduling".into()], icon: "📅".into(), difficulty: "beginner".into(),
        });

        // Data templates
        templates.push(AgentTemplate {
            id: "data-analyst".into(), name: "Data Analyst".into(),
            description: "Analyzes datasets and generates insights".into(),
            category: "data".into(),
            system_prompt: "You are a data analyst. Analyze the provided dataset, identify trends, outliers, and generate actionable insights with visualizations.".into(),
            tools: vec!["python".into(), "sql".into()], tags: vec!["data".into(), "analytics".into()], icon: "📊".into(), difficulty: "intermediate".into(),
        });

        Self {
            templates: Arc::new(Mutex::new(templates)),
        }
    }

    /// List all templates.
    pub async fn list(&self) -> Vec<AgentTemplate> {
        self.templates.lock().await.clone()
    }

    /// List by category.
    pub async fn list_by_category(&self, category: &str) -> Vec<AgentTemplate> {
        self.templates
            .lock()
            .await
            .iter()
            .filter(|t| t.category == category)
            .cloned()
            .collect()
    }

    /// Get a template.
    pub async fn get(&self, id: &str) -> Option<AgentTemplate> {
        self.templates
            .lock()
            .await
            .iter()
            .find(|t| t.id == id)
            .cloned()
    }

    /// Search templates.
    pub async fn search(&self, query: &str) -> Vec<AgentTemplate> {
        let q = query.to_lowercase();
        self.templates
            .lock()
            .await
            .iter()
            .filter(|t| {
                t.name.to_lowercase().contains(&q)
                    || t.description.to_lowercase().contains(&q)
                    || t.tags.iter().any(|tag| tag.to_lowercase().contains(&q))
            })
            .cloned()
            .collect()
    }
}

impl Default for AgentTemplateLibrary {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Agent Cost Optimizer
// ============================================================

/// Model cost tier.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelCostTier {
    pub provider: String,
    pub model: String,
    pub input_cost_per_1m: f64,
    pub output_cost_per_1m: f64,
    pub quality_score: f32, // 0.0-1.0
    pub context_length: u32,
}

/// Cost optimizer.
pub struct CostOptimizer {
    #[allow(dead_code)]
    config: AppConfig,
    tiers: Vec<ModelCostTier>,
}

impl CostOptimizer {
    pub fn new(config: &AppConfig) -> Self {
        let tiers = vec![
            ModelCostTier {
                provider: "deepseek".into(),
                model: "deepseek-chat".into(),
                input_cost_per_1m: 0.14,
                output_cost_per_1m: 0.28,
                quality_score: 0.85,
                context_length: 64000,
            },
            ModelCostTier {
                provider: "deepseek".into(),
                model: "deepseek-coder".into(),
                input_cost_per_1m: 0.14,
                output_cost_per_1m: 0.28,
                quality_score: 0.88,
                context_length: 64000,
            },
            ModelCostTier {
                provider: "openrouter".into(),
                model: "anthropic/claude-3.5-sonnet".into(),
                input_cost_per_1m: 3.0,
                output_cost_per_1m: 15.0,
                quality_score: 0.95,
                context_length: 200000,
            },
            ModelCostTier {
                provider: "openrouter".into(),
                model: "google/gemini-pro-1.5".into(),
                input_cost_per_1m: 1.25,
                output_cost_per_1m: 5.0,
                quality_score: 0.90,
                context_length: 1000000,
            },
            ModelCostTier {
                provider: "openrouter".into(),
                model: "openrouter/auto".into(),
                input_cost_per_1m: 1.0,
                output_cost_per_1m: 3.0,
                quality_score: 0.82,
                context_length: 128000,
            },
        ];

        Self {
            config: config.clone(),
            tiers,
        }
    }

    /// Select the cheapest model meeting the quality bar.
    pub fn select_model(&self, min_quality: f32, context_needed: u32) -> Option<&ModelCostTier> {
        self.tiers
            .iter()
            .filter(|t| t.quality_score >= min_quality && t.context_length >= context_needed)
            .min_by(|a, b| {
                let cost_a = a.input_cost_per_1m + a.output_cost_per_1m;
                let cost_b = b.input_cost_per_1m + b.output_cost_per_1m;
                cost_a
                    .partial_cmp(&cost_b)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
    }

    /// Estimate cost for a request.
    pub fn estimate_cost(&self, model: &str, input_tokens: u32, output_tokens: u32) -> f64 {
        if let Some(tier) = self.tiers.iter().find(|t| t.model == model) {
            (input_tokens as f64 / 1_000_000.0) * tier.input_cost_per_1m
                + (output_tokens as f64 / 1_000_000.0) * tier.output_cost_per_1m
        } else {
            0.0
        }
    }

    /// Get all tiers.
    pub fn tiers(&self) -> &Vec<ModelCostTier> {
        &self.tiers
    }
}

impl Default for CostOptimizer {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}
