//! Hermes AI Agent integration (spec #342).
//! Server-side client for Hermes gateway API with proper auth, validation, and error mapping.

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use reqwest::{
    header::{HeaderMap, HeaderValue, AUTHORIZATION, CONTENT_TYPE},
    Client,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

/// Hermes client configuration.
#[derive(Debug, Clone)]
pub struct HermesConfig {
    pub base_url: String,
    pub api_key: String,
    pub connect_timeout_ms: u64,
    pub read_timeout_ms: u64,
    pub max_retries: u32,
}

impl HermesConfig {
    /// Load and validate config from AppConfig.
    pub fn from_app_config(config: &AppConfig) -> WireResult<Self> {
        let base_url = config
            .hermes_base_url
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("http://127.0.0.1:8642")
            .to_string();

        // Validate URL: HTTPS or loopback only (spec #122 SSRF guard).
        let parsed = url::Url::parse(&base_url)
            .map_err(|e| WireError::Config(format!("invalid hermes base_url: {e}")))?;
        let host = parsed.host_str().unwrap_or("");
        let is_loopback = host == "127.0.0.1" || host == "localhost" || host == "::1";
        let is_https = parsed.scheme() == "https";
        if !is_https && !is_loopback && config.is_production() {
            return Err(WireError::Config(
                "HERMES_BASE_URL must be HTTPS or loopback in production".into(),
            ));
        }

        let api_key = config
            .hermes_api_key
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| WireError::Config("HERMES_API_KEY is required".into()))?;

        if api_key.len() < 32 {
            return Err(WireError::Config(
                "HERMES_API_KEY must be >= 32 chars".into(),
            ));
        }

        let connect_timeout_ms = config.llm_connect_timeout_ms;
        let read_timeout_ms = config.llm_read_timeout_ms;
        let max_retries = config.llm_max_retries;

        Ok(Self {
            base_url,
            api_key: api_key.to_string(),
            connect_timeout_ms,
            read_timeout_ms,
            max_retries,
        })
    }
}

/// Hermes model allow-list (spec #93, #97).
#[derive(Debug, Clone)]
pub struct HermesModelAllowlist {
    models: HashMap<String, ModelPolicy>,
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
struct ModelPolicy {
    max_tokens: Option<u32>,
    allowed_tools: Vec<String>,
}

impl HermesModelAllowlist {
    pub fn new(_config: &AppConfig) -> Self {
        let mut models = HashMap::new();
        // Default policies; can be extended via config
        models.insert(
            "hermes".to_string(),
            ModelPolicy {
                max_tokens: Some(8192),
                allowed_tools: vec![
                    "terminal".to_string(),
                    "file".to_string(),
                    "browser".to_string(),
                ],
            },
        );
        Self { models }
    }

    pub fn validate(&self, model: &str) -> WireResult<()> {
        if !self.models.contains_key(model) {
            return Err(WireError::Validation(format!(
                "model '{}' not in Hermes allow-list",
                model
            )));
        }
        Ok(())
    }

    pub fn max_tokens(&self, model: &str) -> Option<u32> {
        self.models.get(model).and_then(|p| p.max_tokens)
    }
}

/// Hermes client for making authenticated requests to the gateway.
#[derive(Clone)]
pub struct HermesClient {
    config: HermesConfig,
    client: Client,
    allowlist: HermesModelAllowlist,
}

impl HermesClient {
    /// Create a new Hermes client.
    pub fn new(config: Arc<AppConfig>) -> WireResult<Self> {
        let hermes_config = HermesConfig::from_app_config(&config)?;
        let allowlist = HermesModelAllowlist::new(&config);

        let client = Client::builder()
            .timeout(Duration::from_millis(hermes_config.read_timeout_ms))
            .connect_timeout(Duration::from_millis(hermes_config.connect_timeout_ms))
            .build()
            .map_err(|e| WireError::External(format!("failed to create Hermes client: {e}")))?;

        Ok(Self {
            config: hermes_config,
            client,
            allowlist,
        })
    }

    /// Build request headers with authentication.
    fn build_headers(&self) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(
            AUTHORIZATION,
            HeaderValue::from_str(&format!("Bearer {}", self.config.api_key))
                .expect("valid auth header"),
        );
        headers
    }

    /// Validate and bound request body size.
    fn validate_body<T: Serialize>(&self, body: &T, max_bytes: usize) -> WireResult<Vec<u8>> {
        let bytes = serde_json::to_vec(body)
            .map_err(|e| WireError::External(format!("serialize failed: {e}")))?;
        if bytes.len() > max_bytes {
            return Err(WireError::Validation(format!(
                "request body too large: {} > {} bytes",
                bytes.len(),
                max_bytes
            )));
        }
        Ok(bytes)
    }

    /// Execute a request with retry logic.
    async fn execute_request<T: Serialize, R: for<'de> Deserialize<'de>>(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<&T>,
    ) -> WireResult<R> {
        let url = format!("{}{}", self.config.base_url.trim_end_matches('/'), path);

        let mut last_err = None;
        for attempt in 0..=self.config.max_retries {
            let mut req = self
                .client
                .request(method.clone(), &url)
                .headers(self.build_headers());

            if let Some(b) = body {
                let body_bytes = self.validate_body(b, 1024 * 1024)?; // 1MB limit
                req = req.body(body_bytes);
            }

            match req.send().await {
                Ok(resp) => {
                    let status = resp.status();
                    if status.is_success() {
                        return resp
                            .json::<R>()
                            .await
                            .map_err(|e| WireError::External(format!("parse response: {e}")));
                    }
                    let err_body = resp.text().await.unwrap_or_default();
                    last_err = Some(WireError::External(format!(
                        "Hermes {} {}: {} - {}",
                        method, path, status, err_body
                    )));

                    // Don't retry on client errors (4xx)
                    if status.is_client_error() {
                        break;
                    }
                }
                Err(e) => {
                    last_err = Some(WireError::External(format!("request failed: {e}")));
                }
            }

            if attempt < self.config.max_retries {
                tokio::time::sleep(Duration::from_millis(500 * (attempt + 1) as u64)).await;
            }
        }

        Err(last_err.unwrap_or_else(|| WireError::External("Hermes request failed".into())))
    }

    /// Get Hermes version info.
    pub async fn version(&self) -> WireResult<HermesVersion> {
        self.execute_request(reqwest::Method::GET, "/v1/version", None::<&()>)
            .await
    }

    /// Get health/status.
    pub async fn status(&self) -> WireResult<HermesStatus> {
        self.execute_request(reqwest::Method::GET, "/v1/status", None::<&()>)
            .await
    }

    /// Get capabilities.
    pub async fn capabilities(&self) -> WireResult<HermesCapabilities> {
        self.execute_request(reqwest::Method::GET, "/v1/capabilities", None::<&()>)
            .await
    }

    /// List toolsets.
    pub async fn toolsets(&self) -> WireResult<HermesToolsets> {
        self.execute_request(reqwest::Method::GET, "/v1/toolsets", None::<&()>)
            .await
    }

    /// List skills.
    pub async fn skills(&self) -> WireResult<HermesSkills> {
        self.execute_request(reqwest::Method::GET, "/v1/skills", None::<&()>)
            .await
    }

    /// Chat completion (non-streaming).
    pub async fn chat(&self, req: &HermesChatRequest) -> WireResult<HermesChatResponse> {
        self.allowlist.validate(&req.model)?;
        self.execute_request(reqwest::Method::POST, "/v1/chat/completions", Some(req))
            .await
    }

    /// Chat completion (streaming).
    pub async fn chat_stream(&self, req: &HermesChatRequest) -> WireResult<reqwest::Response> {
        self.allowlist.validate(&req.model)?;
        let url = format!(
            "{}/v1/chat/completions",
            self.config.base_url.trim_end_matches('/')
        );
        let body_bytes = self.validate_body(req, 1024 * 1024)?;

        let resp = self
            .client
            .post(&url)
            .headers(self.build_headers())
            .body(body_bytes)
            .send()
            .await
            .map_err(|e| WireError::External(format!("stream request failed: {e}")))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let err_body = resp.text().await.unwrap_or_default();
            return Err(WireError::External(format!(
                "Hermes stream error: {} - {}",
                status, err_body
            )));
        }

        Ok(resp)
    }

    /// Create a run.
    pub async fn create_run(&self, req: &HermesRunRequest) -> WireResult<HermesRun> {
        self.execute_request(reqwest::Method::POST, "/v1/runs", Some(req))
            .await
    }

    /// Get a run.
    pub async fn get_run(&self, run_id: &str) -> WireResult<HermesRun> {
        self.validate_opaque_id(run_id)?;
        self.execute_request(
            reqwest::Method::GET,
            &format!("/v1/runs/{}", run_id),
            None::<&()>,
        )
        .await
    }

    /// Stop a run.
    pub async fn stop_run(&self, run_id: &str) -> WireResult<HermesRun> {
        self.validate_opaque_id(run_id)?;
        self.execute_request(
            reqwest::Method::POST,
            &format!("/v1/runs/{}/stop", run_id),
            None::<&()>,
        )
        .await
    }

    /// Create a session.
    pub async fn create_session(
        &self,
        req: &HermesCreateSessionRequest,
    ) -> WireResult<HermesSession> {
        self.execute_request(reqwest::Method::POST, "/api/sessions", Some(req))
            .await
    }

    /// Get a session.
    pub async fn get_session(&self, session_id: &str) -> WireResult<HermesSession> {
        self.validate_opaque_id(session_id)?;
        self.execute_request(
            reqwest::Method::GET,
            &format!("/api/sessions/{}", session_id),
            None::<&()>,
        )
        .await
    }

    /// List session messages.
    pub async fn list_messages(&self, session_id: &str) -> WireResult<HermesMessages> {
        self.validate_opaque_id(session_id)?;
        self.execute_request(
            reqwest::Method::GET,
            &format!("/api/sessions/{}/messages", session_id),
            None::<&()>,
        )
        .await
    }

    /// Validate opaque ID format (prevent path traversal).
    fn validate_opaque_id(&self, id: &str) -> WireResult<()> {
        if id.is_empty() || id.len() > 128 {
            return Err(WireError::Validation("invalid opaque ID length".into()));
        }
        // Allow alphanumeric, hyphen, underscore
        if !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return Err(WireError::Validation("invalid opaque ID format".into()));
        }
        Ok(())
    }
}

/// Derive tenant-scoped session ID from subject + conversation.
pub fn derive_session_id(tenant_id: &str, user_id: &str, conversation_id: &str) -> String {
    use hmac::{Hmac, Mac};
    use sha2::Sha256;

    type HmacSha256 = Hmac<Sha256>;
    let key = std::env::var("WIREDESK_HERMES_SESSION_KEY")
        .unwrap_or_else(|_| "dev-session-key-change-in-production".to_string());
    let mut mac = HmacSha256::new_from_slice(key.as_bytes()).expect("valid HMAC key");
    let input = format!("{}|{}|{}", tenant_id, user_id, conversation_id);
    mac.update(input.as_bytes());
    let result = mac.finalize().into_bytes();
    hex::encode(&result[..16]) // 16 bytes = 32 hex chars
}

/// Derive session key for Hermes.
pub fn derive_session_key(tenant_id: &str, user_id: &str, conversation_id: &str) -> String {
    use hmac::{Hmac, Mac};
    use sha2::Sha256;

    type HmacSha256 = Hmac<Sha256>;
    let key = std::env::var("WIREDESK_HERMES_SESSION_KEY")
        .unwrap_or_else(|_| "dev-session-key-change-in-production".to_string());
    let mut mac = HmacSha256::new_from_slice(key.as_bytes()).expect("valid HMAC key");
    let input = format!("key|{}|{}|{}", tenant_id, user_id, conversation_id);
    mac.update(input.as_bytes());
    let result = mac.finalize().into_bytes();
    hex::encode(&result[..32]) // 32 bytes = 64 hex chars
}

// ============================================================================
// Request/Response Types
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesVersion {
    pub version: String,
    pub build: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesStatus {
    pub status: String,
    pub uptime_seconds: u64,
    pub memory_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesCapabilities {
    pub models: Vec<String>,
    pub toolsets: Vec<String>,
    pub skills: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesToolsets {
    pub toolsets: Vec<HermesToolset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesToolset {
    pub id: String,
    pub name: String,
    pub tools: Vec<HermesTool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesTool {
    pub name: String,
    pub description: String,
    pub parameters: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesSkills {
    pub skills: Vec<HermesSkill>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesSkill {
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesChatRequest {
    pub model: String,
    pub messages: Vec<HermesChatMessage>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<u32>,
    pub stream: Option<bool>,
    pub tools: Option<Vec<HermesToolCall>>,
    pub tool_choice: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesChatMessage {
    pub role: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<HermesToolCall>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_call_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesToolCall {
    pub id: String,
    pub r#type: String,
    pub function: HermesFunctionCall,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesFunctionCall {
    pub name: String,
    pub arguments: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesChatResponse {
    pub id: String,
    pub object: String,
    pub created: u64,
    pub model: String,
    pub choices: Vec<HermesChoice>,
    pub usage: HermesUsage,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesChoice {
    pub index: u32,
    pub message: HermesChatMessage,
    pub finish_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesUsage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub total_tokens: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesRunRequest {
    pub model: String,
    pub input: String,
    pub tools: Option<Vec<String>>,
    pub metadata: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesRun {
    pub id: String,
    pub status: String,
    pub model: String,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub output: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesCreateSessionRequest {
    pub user_id: String,
    pub metadata: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesSession {
    pub id: String,
    pub user_id: String,
    pub created_at: String,
    pub metadata: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesMessages {
    pub messages: Vec<HermesMessage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HermesMessage {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
}
