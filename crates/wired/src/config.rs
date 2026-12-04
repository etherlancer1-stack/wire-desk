//! Application configuration.
//!
//! Precedence (spec #46): CLI flags > Environment variables > .env file >
//! JSON/TOML config > Safe defaults. Secrets are read strictly from environment
//! variables (spec #47) and never logged.

use crate::error::{WireError, WireResult};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::env;
use std::path::PathBuf;
use std::sync::OnceLock;

/// Read an environment variable with a fallback default.
fn env_or(key: &str, default: &str) -> String {
    env::var(key).unwrap_or_else(|_| default.to_string())
}

/// Read an optional environment variable.
fn env_opt(key: &str) -> Option<String> {
    env::var(key).ok()
}

/// Parse a boolean env var ("1", "true", "yes", "on" => true).
fn env_bool(key: &str, default: bool) -> bool {
    match env::var(key) {
        Ok(v) => matches!(
            v.to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        ),
        Err(_) => default,
    }
}

/// Parse a usize env var; on failure return the default (logged by caller).
fn env_usize(key: &str, default: usize) -> usize {
    env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn env_u64(key: &str, default: u64) -> u64 {
    env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn env_u32(key: &str, default: u32) -> u32 {
    env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn env_u16(key: &str, default: u16) -> u16 {
    env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn env_f64(key: &str, default: f64) -> f64 {
    env::var(key)
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default)
}

fn env_list(key: &str) -> Vec<String> {
    env::var(key)
        .map(|v| {
            v.split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

/// Generate a random secret for development use only.
/// In production, secrets MUST come from environment variables.
fn generate_dev_secret() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes)
}

/// Cache for the ephemeral dev secret so it's stable within a process.
static DEV_JWT_SECRET: OnceLock<String> = OnceLock::new();
static DEV_WEBHOOK_SECRET: OnceLock<String> = OnceLock::new();

fn get_or_generate_dev_jwt_secret() -> String {
    DEV_JWT_SECRET.get_or_init(generate_dev_secret).clone()
}

fn get_or_generate_dev_webhook_secret() -> String {
    DEV_WEBHOOK_SECRET.get_or_init(generate_dev_secret).clone()
}

/// Load configuration from JSON file (for embedded repo configs, etc.)
fn load_json_config(path: &PathBuf) -> WireResult<serde_json::Value> {
    if path.exists() {
        let content = std::fs::read_to_string(path)
            .map_err(|e| WireError::Config(format!("read config file: {e}")))?;
        serde_json::from_str(&content)
            .map_err(|e| WireError::Config(format!("parse config JSON: {e}")))
    } else {
        Ok(serde_json::Value::Null)
    }
}

/// Parse comma-separated key=value pairs into a HashMap
fn parse_kv_list(key: &str) -> std::collections::HashMap<String, String> {
    env::var(key)
        .map(|v| {
            v.split(',')
                .filter_map(|pair| {
                    let parts: Vec<&str> = pair.splitn(2, '=').collect();
                    if parts.len() == 2 {
                        Some((parts[0].trim().to_string(), parts[1].trim().to_string()))
                    } else {
                        None
                    }
                })
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub env: String,
    pub host: String,
    pub port: u16,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub log_dir: PathBuf,
    pub backup_dir: PathBuf,
    pub tmp_dir: PathBuf,
    pub scope_file: PathBuf,
    pub config_file: PathBuf,
    pub log_level: String,
    pub log_format: String,
    pub request_id_header: String,
    pub db_journal_mode: String,
    pub db_synchronous: String,
    pub db_busy_timeout_ms: u32,
    pub db_foreign_keys: bool,
    pub db_temp_store: String,
    pub jwt_secret: String,
    pub webhook_secret: String,
    pub allowed_origins: Vec<String>,
    pub public_grader_enabled: bool,
    pub public_grader_rate_limit_rps: f64,

    // --- LLM Providers ---
    pub openrouter_api_key: Option<String>,
    pub openrouter_base_url: String,
    pub openrouter_referrer: String,
    pub openrouter_title: String,
    pub nvidia_nim_api_key: Option<String>,
    pub nvidia_nim_base_url: String,
    pub gemini_api_key: Option<String>,
    pub gemini_base_url: String,
    pub vertex_ai_project_id: Option<String>,
    pub vertex_ai_location: String,
    pub vertex_ai_credentials: Option<String>,
    pub deepseek_api_key: Option<String>,
    pub deepseek_base_url: String,
    pub anthropic_api_key: Option<String>,
    pub anthropic_base_url: String,
    pub openai_api_key: Option<String>,
    pub openai_base_url: String,
    pub openai_org_id: Option<String>,
    pub xai_api_key: Option<String>,
    pub xai_base_url: String,
    pub zai_api_key: Option<String>,
    pub zai_base_url: String,
    pub local_base_url: String,
    pub ollama_url: String,
    pub lmstudio_url: String,
    pub custom_api_url: Option<String>,
    pub custom_api_key: Option<String>,
    pub model_fast: String,
    pub model_strong: String,
    pub model_coding: String,
    pub model_reasoning: String,
    pub offline_mock: bool,
    pub llm_connect_timeout_ms: u64,
    pub llm_read_timeout_ms: u64,
    pub llm_max_retries: u32,
    pub llm_concurrency: usize,
    /// Per-provider/model cost rates (USD per 1M tokens). Format: "provider:model:input_rate:output_rate"
    pub llm_cost_rates: Vec<String>,

    // --- Hermes AI Agent Gateway ---
    pub hermes_base_url: Option<String>,
    pub hermes_api_key: Option<String>,
    pub hermes_session_key: Option<String>,

    // --- Hermes Bridge Server ---
    pub hermes_bridge_port: u16,
    pub hermes_bridge_url: String,
    pub hermes_path: Option<String>,
    pub hermes_home: Option<String>,
    pub workspace_path: Option<String>,
    pub artex_path: Option<String>,
    pub artex_addr: String,
    pub hermes_bridge_cors_origin: String,
    pub hermes_bridge_timeout_ms: u64,
    pub hermes_python_timeout_ms: u64,

    // --- Agent / Queue Limits ---
    pub agent_max_iterations: usize,
    pub agent_tool_output_cap_chars: usize,
    pub job_max_pending_per_tenant: usize,
    pub job_max_pending_global: usize,
    pub job_lease_ttl_seconds: u64,
    pub job_stale_reap_interval_seconds: u64,
    pub worker_concurrency: usize,
    pub sse_buffer_max_events: usize,

    // --- Cache ---
    pub cache_max_capacity: usize,
    pub cache_ttl_seconds: u64,

    // --- Stripe Billing ---
    pub stripe_secret_key: Option<String>,
    pub stripe_publishable_key: Option<String>,
    pub stripe_webhook_secret: Option<String>,
    pub stripe_success_url: String,
    pub stripe_cancel_url: String,
    pub billing_enforcement: bool,

    // --- E2B Sandbox ---
    pub e2b_api_key: Option<String>,
    pub e2b_template_id: Option<String>,

    // --- Referral / Onboarding ---
    pub referral_code: Option<String>,
    pub onboarding_enabled: bool,

    // --- Feature Flags ---
    pub feature_experimental_agents: bool,
    pub feature_security_scanners: bool,
    pub feature_public_routes: bool,
    pub feature_billing_enforcement: bool,
    pub feature_hermes_bridge: bool,
    pub feature_artex_proxy: bool,
    pub feature_kali_tools: bool,
    pub feature_ai_cost_tracking: bool,

    // --- OAuth Providers ---
    pub github_client_id: Option<String>,
    pub github_client_secret: Option<String>,
    pub github_redirect_uri: String,
    pub google_client_id: Option<String>,
    pub google_client_secret: Option<String>,
    pub google_redirect_uri: String,
    pub gitlab_client_id: Option<String>,
    pub gitlab_client_secret: Option<String>,
    pub gitlab_redirect_uri: String,
    pub microsoft_client_id: Option<String>,
    pub microsoft_client_secret: Option<String>,
    pub microsoft_tenant_id: String,
    pub microsoft_redirect_uri: String,
    pub slack_client_id: Option<String>,
    pub slack_client_secret: Option<String>,
    pub slack_redirect_uri: String,
    pub discord_client_id: Option<String>,
    pub discord_client_secret: Option<String>,
    pub discord_redirect_uri: String,
    pub oauth_state_secret: String,

    // --- Web Browsing / Scraping ---
    pub browserless_url: Option<String>,
    pub browserless_token: Option<String>,
    pub firecrawl_api_key: Option<String>,
    pub firecrawl_base_url: String,

    // --- Security Tools / Intelligence ---
    pub shodan_api_key: Option<String>,
    pub censys_api_id: Option<String>,
    pub censys_api_secret: Option<String>,
    pub fofa_email: Option<String>,
    pub fofa_key: Option<String>,
    pub zoomeye_api_key: Option<String>,
    pub binaryedge_api_key: Option<String>,
    pub securitytrails_api_key: Option<String>,
    pub virustotal_api_key: Option<String>,
    pub hybrid_analysis_api_key: Option<String>,
    pub urlscan_api_key: Option<String>,
    pub otx_api_key: Option<String>,
    pub abuseipdb_api_key: Option<String>,
    pub greynoise_api_key: Option<String>,

    // --- Development Tools / CI/CD ---
    pub github_token: Option<String>,
    pub github_owner: Option<String>,
    pub github_repo: Option<String>,
    pub gitlab_token: Option<String>,
    pub gitlab_url: String,
    pub docker_username: Option<String>,
    pub docker_password: Option<String>,
    pub docker_registry: String,

    // --- Notifications / Webhooks ---
    pub slack_webhook_url: Option<String>,
    pub discord_webhook_url: Option<String>,
    pub teams_webhook_url: Option<String>,
    pub generic_webhook_url: Option<String>,
    pub generic_webhook_secret: Option<String>,
    pub pagerduty_integration_key: Option<String>,
    pub opsgenie_api_key: Option<String>,

    // --- Safe Harbor / Legal ---
    pub authorized_use_acknowledged: bool,
    pub scope_strict_mode: bool,

    // --- Experimental / Advanced ---
    pub debug_endpoints: bool,
    pub user_agent: String,
    pub external_api_rate_limit: f64,
    pub metrics_enabled: bool,
    pub metrics_port: u16,

    // --- Repository / Git Integrations ---
    pub embedded_repos: std::collections::HashMap<String, String>,
    pub git_username: Option<String>,
    pub git_token: Option<String>,

    // --- Plugin System ---
    pub plugin_dir: PathBuf,
    pub plugin_hot_reload: bool,

    // --- Tor Network Integration ---
    pub tor_enabled: bool,
    pub tor_socks5_proxy: String,
    pub tor_control_port: u16,
    pub tor_control_password: Option<String>,
    pub tor_onion_service_dir: Option<String>,
    pub tor_circuit_timeout_ms: u64,
    pub tor_new_circuit_period_secs: u64,
    pub tor_enforce_onion_only: bool,
    pub tor_bridge_lines: Vec<String>,
    pub tor_entry_nodes: Option<String>,
    pub tor_exit_nodes: Option<String>,
    pub tor_exclude_nodes: Option<String>,
    pub tor_strict_nodes: bool,
    pub tor_use_bridges: bool,
    pub tor_client_only: bool,
    pub tor_avoid_disk_writes: bool,
    pub tor_safe_logging: bool,
}

impl AppConfig {
    /// Load configuration from `.env` (if present, without overriding explicit
    /// env vars) and environment variables. Never overrides an already-set env
    /// var with a `.env` value (dotenvy default behavior).
    pub fn load() -> WireResult<Self> {
        dotenvy::dotenv().ok();

        Ok(Self {
            env: env_or("WIREDESK_ENV", "development"),
            host: env_or("WIREDESK_HOST", "0.0.0.0"),
            port: env_or("WIREDESK_PORT", "8080")
                .parse()
                .unwrap_or(8080),
            data_dir: PathBuf::from(env_or("WIREDESK_DATA_DIR", "./data")),
            db_path: PathBuf::from(env_or("WIREDESK_DB_PATH", "./data/wire-desk.db")),
            log_dir: PathBuf::from(env_or("WIREDESK_LOG_DIR", "./logs")),
            backup_dir: PathBuf::from(env_or("WIREDESK_BACKUP_DIR", "./backups")),
            tmp_dir: PathBuf::from(env_or("WIREDESK_TMP_DIR", "./tmp")),
            scope_file: PathBuf::from(env_or(
                "WIREDESK_SCOPE_FILE",
                "./data/scope.allowlist.json",
            )),
            config_file: PathBuf::from(env_or(
                "WIREDESK_CONFIG_FILE",
                "./data/config.json",
            )),
            log_level: env_or("WIREDESK_LOG_LEVEL", "info"),
            log_format: env_or("WIREDESK_LOG_FORMAT", "json"),
            request_id_header: env_or("WIREDESK_REQUEST_ID_HEADER", "X-Request-Id"),
            db_journal_mode: env_or("WIREDESK_DB_JOURNAL_MODE", "WAL"),
            db_synchronous: env_or("WIREDESK_DB_SYNCHRONOUS", "NORMAL"),
            db_busy_timeout_ms: env_u32("WIREDESK_DB_BUSY_TIMEOUT_MS", 5000),
            db_foreign_keys: env_bool("WIREDESK_DB_FOREIGN_KEYS", true),
            db_temp_store: env_or("WIREDESK_DB_TEMP_STORE", "MEMORY"),
            jwt_secret: env::var("WIREDESK_JWT_SECRET").unwrap_or_else(|_| {
                if env::var("WIREDESK_ENV").unwrap_or_default() == "production" {
                    // Fail fast in production - will be caught by validate()
                    "MISSING_JWT_SECRET_IN_PRODUCTION".to_string()
                } else {
                    get_or_generate_dev_jwt_secret()
                }
            }),
            webhook_secret: env::var("WIREDESK_WEBHOOK_SECRET").unwrap_or_else(|_| {
                if env::var("WIREDESK_ENV").unwrap_or_default() == "production" {
                    // Fail fast in production - will be caught by validate()
                    "MISSING_WEBHOOK_SECRET_IN_PRODUCTION".to_string()
                } else {
                    get_or_generate_dev_webhook_secret()
                }
            }),
            allowed_origins: env_list("WIREDESK_ALLOWED_ORIGINS"),
            public_grader_enabled: env_bool("WIREDESK_PUBLIC_GRADER_ENABLED", true),
            public_grader_rate_limit_rps: env_f64(
                "WIREDESK_PUBLIC_GRADER_RATE_LIMIT_RPS",
                2.0,
            ),
            openrouter_api_key: env_opt("WIREDESK_OPENROUTER_API_KEY"),
            openrouter_base_url: env_or(
                "WIREDESK_OPENROUTER_BASE_URL",
                "https://openrouter.ai/api/v1",
            ),
            openrouter_referrer: env_or("WIREDESK_OPENROUTER_REFERRER", "https://wire-desk.local"),
            openrouter_title: env_or("WIREDESK_OPENROUTER_TITLE", "Wire Desk"),
            nvidia_nim_api_key: env_opt("WIREDESK_NVIDIA_NIM_API_KEY"),
            nvidia_nim_base_url: env_or(
                "WIREDESK_NVIDIA_NIM_BASE_URL",
                "https://integrate.api.nvidia.com/v1",
            ),
            gemini_api_key: env_opt("WIREDESK_GEMINI_API_KEY"),
            gemini_base_url: env_or(
                "WIREDESK_GEMINI_BASE_URL",
                "https://generativelanguage.googleapis.com/v1beta",
            ),
            vertex_ai_project_id: env_opt("WIREDESK_VERTEX_AI_PROJECT_ID"),
            vertex_ai_location: env_or("WIREDESK_VERTEX_AI_LOCATION", "us-central1"),
            vertex_ai_credentials: env_opt("WIREDESK_VERTEX_AI_CREDENTIALS"),
            deepseek_api_key: env_opt("WIREDESK_DEEPSEEK_API_KEY"),
            deepseek_base_url: env_or(
                "WIREDESK_DEEPSEEK_BASE_URL",
                "https://api.deepseek.com/v1",
            ),
            anthropic_api_key: env_opt("WIREDESK_ANTHROPIC_API_KEY"),
            anthropic_base_url: env_or(
                "WIREDESK_ANTHROPIC_BASE_URL",
                "https://api.anthropic.com/v1",
            ),
            openai_api_key: env_opt("WIREDESK_OPENAI_API_KEY"),
            openai_base_url: env_or(
                "WIREDESK_OPENAI_BASE_URL",
                "https://api.openai.com/v1",
            ),
            openai_org_id: env_opt("WIREDESK_OPENAI_ORG_ID"),
            xai_api_key: env_opt("WIREDESK_XAI_API_KEY"),
            xai_base_url: env_or("WIREDESK_XAI_BASE_URL", "https://api.x.ai/v1"),
            zai_api_key: env_opt("WIREDESK_ZAI_API_KEY"),
            zai_base_url: env_or("WIREDESK_ZAI_BASE_URL", "https://api.z.ai/api/paas/v4"),
            local_base_url: env_or("WIREDESK_LOCAL_BASE_URL", "http://localhost:11434/v1"),
            ollama_url: env_or("WIREDESK_OLLAMA_URL", "http://localhost:11434"),
            lmstudio_url: env_or("WIREDESK_LMSTUDIO_URL", "http://localhost:1234/v1"),
            custom_api_url: env_opt("WIREDESK_CUSTOM_API_URL"),
            custom_api_key: env_opt("WIREDESK_CUSTOM_API_KEY"),
            model_fast: env_or("WIREDESK_MODEL_FAST", "deepseek-chat"),
            model_strong: env_or("WIREDESK_MODEL_STRONG", "openrouter/auto"),
            model_coding: env_or("WIREDESK_MODEL_CODING", "openrouter/deepseek/deepseek-coder"),
            model_reasoning: env_or("WIREDESK_MODEL_REASONING", "openrouter/anthropic/claude-3.5-sonnet"),
            offline_mock: env_bool("WIREDESK_OFFLINE_MOCK", false),
            llm_connect_timeout_ms: env_u64("WIREDESK_LLM_CONNECT_TIMEOUT_MS", 5000),
            llm_read_timeout_ms: env_u64("WIREDESK_LLM_READ_TIMEOUT_MS", 30000),
            llm_max_retries: env_u32("WIREDESK_LLM_MAX_RETRIES", 3),
            llm_concurrency: env_usize("WIREDESK_LLM_CONCURRENCY", 4),
            llm_cost_rates: env_list("WIREDESK_LLM_COST_RATES"),
            hermes_base_url: env_opt("HERMES_BASE_URL"),
            hermes_api_key: env_opt("HERMES_API_KEY"),
            hermes_session_key: env_opt("WIREDESK_HERMES_SESSION_KEY"),
            hermes_bridge_port: env_u16("HERMES_BRIDGE_PORT", 8085),
            hermes_bridge_url: env_or("HERMES_BRIDGE_URL", "http://localhost:8085/bridge"),
            hermes_path: env_opt("HERMES_PATH"),
            hermes_home: env_opt("HERMES_HOME"),
            workspace_path: env_opt("WORKSPACE_PATH"),
            artex_path: env_opt("ARTEX_PATH"),
            artex_addr: env_or("ARTEX_ADDR", "http://127.0.0.1:8787"),
            hermes_bridge_cors_origin: env_or("HERMES_BRIDGE_CORS_ORIGIN", "same-origin"),
            hermes_bridge_timeout_ms: env_u64("HERMES_BRIDGE_TIMEOUT_MS", 60000),
            hermes_python_timeout_ms: env_u64("HERMES_PYTHON_TIMEOUT_MS", 120000),
            agent_max_iterations: env_usize("WIREDESK_AGENT_MAX_ITERATIONS", 10),
            agent_tool_output_cap_chars: env_usize(
                "WIREDESK_AGENT_TOOL_OUTPUT_CAP_CHARS",
                8000,
            ),
            job_max_pending_per_tenant: env_usize(
                "WIREDESK_JOB_MAX_PENDING_PER_TENANT",
                100,
            ),
            job_max_pending_global: env_usize(
                "WIREDESK_JOB_MAX_PENDING_GLOBAL",
                1000,
            ),
            job_lease_ttl_seconds: env_u64("WIREDESK_JOB_LEASE_TTL_SECONDS", 300),
            job_stale_reap_interval_seconds: env_u64(
                "WIREDESK_JOB_STALE_REAP_INTERVAL_SECONDS",
                60,
            ),
            worker_concurrency: env_usize("WIREDESK_WORKER_CONCURRENCY", 4),
            sse_buffer_max_events: env_usize("WIREDESK_SSE_BUFFER_MAX_EVENTS", 500),
            cache_max_capacity: env_usize("WIREDESK_CACHE_MAX_CAPACITY", 1024),
            cache_ttl_seconds: env_u64("WIREDESK_CACHE_TTL_SECONDS", 300),
            stripe_secret_key: env_opt("STRIPE_SECRET_KEY"),
            stripe_publishable_key: env_opt("STRIPE_PUBLISHABLE_KEY"),
            stripe_webhook_secret: env_opt("STRIPE_WEBHOOK_SECRET"),
            stripe_success_url: env_or(
                "WIREDESK_STRIPE_SUCCESS_URL",
                "http://localhost:8080/billing/success",
            ),
            stripe_cancel_url: env_or(
                "WIREDESK_STRIPE_CANCEL_URL",
                "http://localhost:8080/billing/cancel",
            ),
            billing_enforcement: env_bool("WIREDESK_BILLING_ENFORCEMENT", true),
            e2b_api_key: env_opt("E2B_API_KEY"),
            e2b_template_id: env_opt("E2B_TEMPLATE_ID"),
            referral_code: env_opt("WIREDESK_REFERRAL_CODE"),
            onboarding_enabled: env_bool("WIREDESK_ONBOARDING_ENABLED", true),
            feature_experimental_agents: env_bool(
                "WIREDESK_FEATURE_EXPERIMENTAL_AGENTS",
                false,
            ),
            feature_security_scanners: env_bool(
                "WIREDESK_FEATURE_SECURITY_SCANNERS",
                true,
            ),
            feature_public_routes: env_bool("WIREDESK_FEATURE_PUBLIC_ROUTES", true),
            feature_billing_enforcement: env_bool(
                "WIREDESK_FEATURE_BILLING_ENFORCEMENT",
                true,
            ),
            feature_hermes_bridge: env_bool("WIREDESK_FEATURE_HERMES_BRIDGE", true),
            feature_artex_proxy: env_bool("WIREDESK_FEATURE_ARTEX_PROXY", true),
            feature_kali_tools: env_bool("WIREDESK_FEATURE_KALI_TOOLS", true),
            feature_ai_cost_tracking: env_bool("WIREDESK_FEATURE_AI_COST_TRACKING", true),
            github_client_id: env_opt("WIREDESK_GITHUB_CLIENT_ID"),
            github_client_secret: env_opt("WIREDESK_GITHUB_CLIENT_SECRET"),
            github_redirect_uri: env_or(
                "WIREDESK_GITHUB_REDIRECT_URI",
                "http://localhost:8080/api/v1/auth/callback/github",
            ),
            google_client_id: env_opt("WIREDESK_GOOGLE_CLIENT_ID"),
            google_client_secret: env_opt("WIREDESK_GOOGLE_CLIENT_SECRET"),
            google_redirect_uri: env_or(
                "WIREDESK_GOOGLE_REDIRECT_URI",
                "http://localhost:8080/api/v1/auth/callback/google",
            ),
            gitlab_client_id: env_opt("WIREDESK_GITLAB_CLIENT_ID"),
            gitlab_client_secret: env_opt("WIREDESK_GITLAB_CLIENT_SECRET"),
            gitlab_redirect_uri: env_or(
                "WIREDESK_GITLAB_REDIRECT_URI",
                "http://localhost:8080/api/v1/auth/callback/gitlab",
            ),
            microsoft_client_id: env_opt("WIREDESK_MICROSOFT_CLIENT_ID"),
            microsoft_client_secret: env_opt("WIREDESK_MICROSOFT_CLIENT_SECRET"),
            microsoft_tenant_id: env_or("WIREDESK_MICROSOFT_TENANT_ID", "common"),
            microsoft_redirect_uri: env_or(
                "WIREDESK_MICROSOFT_REDIRECT_URI",
                "http://localhost:8080/api/v1/auth/callback/microsoft",
            ),
            slack_client_id: env_opt("WIREDESK_SLACK_CLIENT_ID"),
            slack_client_secret: env_opt("WIREDESK_SLACK_CLIENT_SECRET"),
            slack_redirect_uri: env_or(
                "WIREDESK_SLACK_REDIRECT_URI",
                "http://localhost:8080/api/v1/auth/callback/slack",
            ),
            discord_client_id: env_opt("WIREDESK_DISCORD_CLIENT_ID"),
            discord_client_secret: env_opt("WIREDESK_DISCORD_CLIENT_SECRET"),
            discord_redirect_uri: env_or(
                "WIREDESK_DISCORD_REDIRECT_URI",
                "http://localhost:8080/api/v1/auth/callback/discord",
            ),
            oauth_state_secret: env_or(
                "WIREDESK_OAUTH_STATE_SECRET",
                "change-me-in-production-min-32-chars",
            ),
            browserless_url: env_opt("WIREDESK_BROWSERLESS_URL"),
            browserless_token: env_opt("WIREDESK_BROWSERLESS_TOKEN"),
            firecrawl_api_key: env_opt("WIREDESK_FIRECRAWL_API_KEY"),
            firecrawl_base_url: env_or(
                "WIREDESK_FIRECRAWL_BASE_URL",
                "https://api.firecrawl.dev",
            ),
            shodan_api_key: env_opt("WIREDESK_SHODAN_API_KEY"),
            censys_api_id: env_opt("WIREDESK_CENSYS_API_ID"),
            censys_api_secret: env_opt("WIREDESK_CENSYS_API_SECRET"),
            fofa_email: env_opt("WIREDESK_FOFA_EMAIL"),
            fofa_key: env_opt("WIREDESK_FOFA_KEY"),
            zoomeye_api_key: env_opt("WIREDESK_ZOOMEYE_API_KEY"),
            binaryedge_api_key: env_opt("WIREDESK_BINARYEDGE_API_KEY"),
            securitytrails_api_key: env_opt("WIREDESK_SECURITYTRAILS_API_KEY"),
            virustotal_api_key: env_opt("WIREDESK_VIRUSTOTAL_API_KEY"),
            hybrid_analysis_api_key: env_opt("WIREDESK_HYBRID_ANALYSIS_API_KEY"),
            urlscan_api_key: env_opt("WIREDESK_URLSCAN_API_KEY"),
            otx_api_key: env_opt("WIREDESK_OTX_API_KEY"),
            abuseipdb_api_key: env_opt("WIREDESK_ABUSEIPDB_API_KEY"),
            greynoise_api_key: env_opt("WIREDESK_GREYNOISE_API_KEY"),
            github_token: env_opt("WIREDESK_GITHUB_TOKEN"),
            github_owner: env_opt("WIREDESK_GITHUB_OWNER"),
            github_repo: env_opt("WIREDESK_GITHUB_REPO"),
            gitlab_token: env_opt("WIREDESK_GITLAB_TOKEN"),
            gitlab_url: env_or("WIREDESK_GITLAB_URL", "https://gitlab.com"),
            docker_username: env_opt("WIREDESK_DOCKER_USERNAME"),
            docker_password: env_opt("WIREDESK_DOCKER_PASSWORD"),
            docker_registry: env_or("WIREDESK_DOCKER_REGISTRY", "docker.io"),
            slack_webhook_url: env_opt("WIREDESK_SLACK_WEBHOOK_URL"),
            discord_webhook_url: env_opt("WIREDESK_DISCORD_WEBHOOK_URL"),
            teams_webhook_url: env_opt("WIREDESK_TEAMS_WEBHOOK_URL"),
            generic_webhook_url: env_opt("WIREDESK_GENERIC_WEBHOOK_URL"),
            generic_webhook_secret: env_opt("WIREDESK_GENERIC_WEBHOOK_SECRET"),
            pagerduty_integration_key: env_opt("WIREDESK_PAGERDUTY_INTEGRATION_KEY"),
            opsgenie_api_key: env_opt("WIREDESK_OPSGENIE_API_KEY"),
            authorized_use_acknowledged: env_bool(
                "WIREDESK_AUTHORIZED_USE_ACKNOWLEDGED",
                false,
            ),
            scope_strict_mode: env_bool("WIREDESK_SCOPE_STRICT_MODE", true),
            debug_endpoints: env_bool("WIREDESK_DEBUG_ENDPOINTS", false),
            user_agent: env_or(
                "WIREDESK_USER_AGENT",
                "WireDesk/1.0 (+https://wire-desk.local)",
            ),
            external_api_rate_limit: env_f64("WIREDESK_EXTERNAL_API_RATE_LIMIT", 10.0),
            metrics_enabled: env_bool("WIREDESK_METRICS_ENABLED", false),
            metrics_port: env_u16("WIREDESK_METRICS_PORT", 9090),
            embedded_repos: parse_kv_list("WIREDESK_EMBEDDED_REPOS"),
            git_username: env_opt("WIREDESK_GIT_USERNAME"),
            git_token: env_opt("WIREDESK_GIT_TOKEN"),
            plugin_dir: PathBuf::from(env_or("WIREDESK_PLUGIN_DIR", "./plugins")),
            plugin_hot_reload: env_bool("WIREDESK_PLUGIN_HOT_RELOAD", false),
            tor_enabled: env_bool("WIREDESK_TOR_ENABLED", false),
            tor_socks5_proxy: env_or("WIREDESK_TOR_SOCKS5_PROXY", "127.0.0.1:9050"),
            tor_control_port: env_u16("WIREDESK_TOR_CONTROL_PORT", 9051),
            tor_control_password: env_opt("WIREDESK_TOR_CONTROL_PASSWORD"),
            tor_onion_service_dir: env_opt("WIREDESK_TOR_ONION_SERVICE_DIR"),
            tor_circuit_timeout_ms: env_u64("WIREDESK_TOR_CIRCUIT_TIMEOUT_MS", 30000),
            tor_new_circuit_period_secs: env_u64("WIREDESK_TOR_NEW_CIRCUIT_PERIOD_SECS", 300),
            tor_enforce_onion_only: env_bool("WIREDESK_TOR_ENFORCE_ONION_ONLY", false),
            tor_bridge_lines: env_list("WIREDESK_TOR_BRIDGE_LINES"),
            tor_entry_nodes: env_opt("WIREDESK_TOR_ENTRY_NODES"),
            tor_exit_nodes: env_opt("WIREDESK_TOR_EXIT_NODES"),
            tor_exclude_nodes: env_opt("WIREDESK_TOR_EXCLUDE_NODES"),
            tor_strict_nodes: env_bool("WIREDESK_TOR_STRICT_NODES", false),
            tor_use_bridges: env_bool("WIREDESK_TOR_USE_BRIDGES", false),
            tor_client_only: env_bool("WIREDESK_TOR_CLIENT_ONLY", true),
            tor_avoid_disk_writes: env_bool("WIREDESK_TOR_AVOID_DISK_WRITES", true),
            tor_safe_logging: env_bool("WIREDESK_TOR_SAFE_LOGGING", true),
        })
    }

    /// Fail-fast validation (spec #40, #241). Never silent bad config.
    pub fn validate(&self) -> WireResult<()> {
        if self.env == "production" {
            let weak = self.jwt_secret == "change-me-in-development"
                || self.jwt_secret.len() < 32;
            if weak {
                return Err(WireError::Config(
                    "WIREDESK_JWT_SECRET must be >= 32 chars and not the default in production"
                        .to_string(),
                ));
            }
            let webhook_weak = self.webhook_secret == "change-me-in-development"
                || self.webhook_secret.len() < 32;
            if webhook_weak {
                return Err(WireError::Config(
                    "WIREDESK_WEBHOOK_SECRET must be >= 32 chars and not the default in production"
                        .to_string(),
                ));
            }
            let oauth_state_weak = self.oauth_state_secret == "change-me-in-production-min-32-chars"
                || self.oauth_state_secret == "change-me-in-development"
                || self.oauth_state_secret.len() < 32;
            if oauth_state_weak {
                return Err(WireError::Config(
                    "WIREDESK_OAUTH_STATE_SECRET must be >= 32 chars and not the default in production"
                        .to_string(),
                ));
            }
            if self.feature_public_routes && !self.authorized_use_acknowledged {
                return Err(WireError::Config(
                    "WIREDESK_AUTHORIZED_USE_ACKNOWLEDGED must be true when public routes are enabled in production"
                        .to_string(),
                ));
            }
        }
        if self.job_max_pending_per_tenant == 0 {
            return Err(WireError::Config(
                "WIREDESK_JOB_MAX_PENDING_PER_TENANT must be > 0".to_string(),
            ));
        }
        if self.agent_max_iterations == 0 || self.agent_max_iterations > 100 {
            return Err(WireError::Config(
                "WIREDESK_AGENT_MAX_ITERATIONS must be between 1 and 100".to_string(),
            ));
        }
        Ok(())
    }

    pub fn is_production(&self) -> bool {
        self.env == "production"
    }

    pub fn is_test(&self) -> bool {
        self.env == "test"
    }

    /// Ensure runtime directories exist (data, logs, backups, tmp).
    pub fn ensure_dirs(&self) -> WireResult<()> {
        for dir in [
            &self.data_dir,
            &self.log_dir,
            &self.backup_dir,
            &self.tmp_dir,
        ] {
            std::fs::create_dir_all(dir).map_err(|e| {
                WireError::Database(format!("failed to create dir {:?}: {}", dir, e))
            })?;
        }
        Ok(())
    }
}

impl Default for AppConfig {
    fn default() -> Self {
        // Safe defaults; callers should call load() + validate() instead.
        Self {
            env: "development".into(),
            host: "127.0.0.1".into(),
            port: 8080,
            data_dir: PathBuf::from("./data"),
            db_path: PathBuf::from("./data/wire-desk.db"),
            log_dir: PathBuf::from("./logs"),
            backup_dir: PathBuf::from("./backups"),
            tmp_dir: PathBuf::from("./tmp"),
            scope_file: PathBuf::from("./data/scope.allowlist.json"),
            config_file: PathBuf::from("./data/config.json"),
            log_level: "info".into(),
            log_format: "plain".into(),
            request_id_header: "X-Request-Id".into(),
            db_journal_mode: "WAL".into(),
            db_synchronous: "NORMAL".into(),
            db_busy_timeout_ms: 5000,
            db_foreign_keys: true,
            db_temp_store: "MEMORY".into(),
            jwt_secret: "change-me-in-development".into(),
            webhook_secret: "change-me-in-development".into(),
            allowed_origins: vec!["http://localhost:8080".into()],
            public_grader_enabled: true,
            public_grader_rate_limit_rps: 2.0,
            openrouter_api_key: None,
            openrouter_base_url: "https://openrouter.ai/api/v1".into(),
            openrouter_referrer: "https://wire-desk.local".into(),
            openrouter_title: "Wire Desk".into(),
            nvidia_nim_api_key: None,
            nvidia_nim_base_url: "https://integrate.api.nvidia.com/v1".into(),
            gemini_api_key: None,
            gemini_base_url: "https://generativelanguage.googleapis.com/v1beta".into(),
            vertex_ai_project_id: None,
            vertex_ai_location: "us-central1".into(),
            vertex_ai_credentials: None,
            deepseek_api_key: None,
            deepseek_base_url: "https://api.deepseek.com/v1".into(),
            anthropic_api_key: None,
            anthropic_base_url: "https://api.anthropic.com/v1".into(),
            openai_api_key: None,
            openai_base_url: "https://api.openai.com/v1".into(),
            openai_org_id: None,
            xai_api_key: None,
            xai_base_url: "https://api.x.ai/v1".into(),
            zai_api_key: None,
            zai_base_url: "https://api.z.ai/api/paas/v4".into(),
            local_base_url: "http://localhost:11434/v1".into(),
            ollama_url: "http://localhost:11434".into(),
            lmstudio_url: "http://localhost:1234/v1".into(),
            custom_api_url: None,
            custom_api_key: None,
            model_fast: "deepseek-chat".into(),
            model_strong: "openrouter/auto".into(),
            model_coding: "openrouter/deepseek/deepseek-coder".into(),
            model_reasoning: "openrouter/anthropic/claude-3.5-sonnet".into(),
            offline_mock: true,
            llm_connect_timeout_ms: 5000,
            llm_read_timeout_ms: 30000,
            llm_max_retries: 3,
            llm_concurrency: 4,
            llm_cost_rates: vec![],
            hermes_base_url: None,
            hermes_api_key: None,
            hermes_session_key: None,
            hermes_bridge_port: 8085,
            hermes_bridge_url: "http://localhost:8085/bridge".into(),
            hermes_path: None,
            hermes_home: None,
            workspace_path: None,
            artex_path: None,
            artex_addr: "http://127.0.0.1:8787".into(),
            hermes_bridge_cors_origin: "same-origin".into(),
            hermes_bridge_timeout_ms: 60000,
            hermes_python_timeout_ms: 120000,
            agent_max_iterations: 10,
            agent_tool_output_cap_chars: 8000,
            job_max_pending_per_tenant: 100,
            job_max_pending_global: 1000,
            job_lease_ttl_seconds: 300,
            job_stale_reap_interval_seconds: 60,
            worker_concurrency: 4,
            sse_buffer_max_events: 500,
            cache_max_capacity: 1024,
            cache_ttl_seconds: 300,
            stripe_secret_key: None,
            stripe_publishable_key: None,
            stripe_webhook_secret: None,
            stripe_success_url: "http://localhost:8080/billing/success".into(),
            stripe_cancel_url: "http://localhost:8080/billing/cancel".into(),
            billing_enforcement: true,
            e2b_api_key: None,
            e2b_template_id: None,
            referral_code: None,
            onboarding_enabled: true,
            feature_experimental_agents: false,
            feature_security_scanners: true,
            feature_public_routes: true,
            feature_billing_enforcement: true,
            feature_hermes_bridge: true,
            feature_artex_proxy: true,
            feature_kali_tools: true,
            feature_ai_cost_tracking: true,
            github_client_id: None,
            github_client_secret: None,
            github_redirect_uri: "http://localhost:8080/api/v1/auth/callback/github".into(),
            google_client_id: None,
            google_client_secret: None,
            google_redirect_uri: "http://localhost:8080/api/v1/auth/callback/google".into(),
            gitlab_client_id: None,
            gitlab_client_secret: None,
            gitlab_redirect_uri: "http://localhost:8080/api/v1/auth/callback/gitlab".into(),
            microsoft_client_id: None,
            microsoft_client_secret: None,
            microsoft_tenant_id: "common".into(),
            microsoft_redirect_uri: "http://localhost:8080/api/v1/auth/callback/microsoft".into(),
            slack_client_id: None,
            slack_client_secret: None,
            slack_redirect_uri: "http://localhost:8080/api/v1/auth/callback/slack".into(),
            discord_client_id: None,
            discord_client_secret: None,
            discord_redirect_uri: "http://localhost:8080/api/v1/auth/callback/discord".into(),
            oauth_state_secret: "change-me-in-production-min-32-chars".into(),
            browserless_url: None,
            browserless_token: None,
            firecrawl_api_key: None,
            firecrawl_base_url: "https://api.firecrawl.dev".into(),
            shodan_api_key: None,
            censys_api_id: None,
            censys_api_secret: None,
            fofa_email: None,
            fofa_key: None,
            zoomeye_api_key: None,
            binaryedge_api_key: None,
            securitytrails_api_key: None,
            virustotal_api_key: None,
            hybrid_analysis_api_key: None,
            urlscan_api_key: None,
            otx_api_key: None,
            abuseipdb_api_key: None,
            greynoise_api_key: None,
            github_token: None,
            github_owner: None,
            github_repo: None,
            gitlab_token: None,
            gitlab_url: "https://gitlab.com".into(),
            docker_username: None,
            docker_password: None,
            docker_registry: "docker.io".into(),
            slack_webhook_url: None,
            discord_webhook_url: None,
            teams_webhook_url: None,
            generic_webhook_url: None,
            generic_webhook_secret: None,
            pagerduty_integration_key: None,
            opsgenie_api_key: None,
            authorized_use_acknowledged: false,
            scope_strict_mode: true,
            debug_endpoints: false,
            user_agent: "WireDesk/1.0 (+https://wire-desk.local)".into(),
            external_api_rate_limit: 10.0,
            metrics_enabled: false,
            metrics_port: 9090,
            embedded_repos: std::collections::HashMap::new(),
            git_username: None,
            git_token: None,
            plugin_dir: PathBuf::from("./plugins"),
            plugin_hot_reload: false,
            tor_enabled: false,
            tor_socks5_proxy: "127.0.0.1:9050".into(),
            tor_control_port: 9051,
            tor_control_password: None,
            tor_onion_service_dir: None,
            tor_circuit_timeout_ms: 30000,
            tor_new_circuit_period_secs: 300,
            tor_enforce_onion_only: false,
            tor_bridge_lines: vec![],
            tor_entry_nodes: None,
            tor_exit_nodes: None,
            tor_exclude_nodes: None,
            tor_strict_nodes: false,
            tor_use_bridges: false,
            tor_client_only: true,
            tor_avoid_disk_writes: true,
            tor_safe_logging: true,
        }
    }
}
