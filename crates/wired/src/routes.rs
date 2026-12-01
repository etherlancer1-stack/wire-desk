//! REST API route definitions (specs #201-207, #175-179).
//! Consistent API envelope (spec #194), request ID propagation (spec #196).

use crate::auth::{Auth, OAuthProviderConfig, OAuthTokenResponse, OAuthUserInfo};
use crate::config::AppConfig;
use crate::error::{ErrorCode, WireError, WireResult};
use crate::hermes_routes::hermes_router as hermes_routes_router;
use crate::middleware::{AppState, auth_context, auth_middleware};
use crate::models::{ApiEnvelope, utc_now, NewOAuthAccount, NewOAuthState, NewUser, OAuthAccount, OAuthProvider, OAuthState, User};
use axum::{
    extract::{Path, State, Query},
    response::{Html, IntoResponse, Json, Redirect},
    routing::{get, post, patch, delete},
    Router,
};
use chrono::{Duration, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::path::PathBuf;
use tower_http::services::ServeDir;
use urlencoding;

pub fn router(state: Arc<AppState>) -> Router {
    let web_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../web");
    
    Router::new()
        // Public health / status (no auth).
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/api/v1/status", get(status))
        .route("/api/v1/openapi.json", get(openapi_spec))
        // Frontend config endpoint (public, no auth)
        .route("/api/v1/config/public", get(public_config))
        // Auth routes (spec #201).
        .route("/api/v1/auth/register", post(auth_register))
        .route("/api/v1/auth/login", post(auth_login))
        .route("/api/v1/auth/me", get(auth_me))
        // OAuth routes (GitHub, Google).
        .route("/api/v1/auth/oauth/providers", get(list_oauth_providers))
        .route("/api/v1/auth/oauth/start/:provider", get(oauth_start))
        .route("/api/v1/auth/callback/:provider", get(oauth_callback))
        // Google PKCE token exchange (for frontend-initiated PKCE flow).
        .route("/api/v1/auth/google/token", post(google_token_exchange))
        .route("/api/v1/auth/google/refresh", post(google_token_refresh))
        // API key routes (spec #202).
        .route("/api/v1/keys", post(create_api_key).get(list_api_keys))
        .route("/api/v1/keys/:id", delete(delete_api_key))
        // Workspace routes (spec #203).
        .route("/api/v1/workspaces", post(create_workspace).get(list_workspaces))
        .route("/api/v1/workspaces/:id", get(get_workspace))
        .route("/api/v1/workspaces/:id/scope", patch(update_workspace_scope))
        // Agent routes (spec #204).
        .route("/api/v1/agents/runs", post(create_agent_run).get(list_agent_runs))
        .route("/api/v1/agents/runs/:id", get(get_agent_run))
        .route("/api/v1/agents/runs/:id/cancel", post(cancel_agent_run))
        .route("/api/v1/agents/runs/:id/stream", get(stream_agent_run))
        // Security scan routes (spec #205).
        .route("/api/v1/scans", post(create_scan).get(list_scans))
        .route("/api/v1/scans/:id", get(get_scan))
        .route("/api/v1/scans/:id/findings", get(list_findings))
        .route("/api/v1/findings/:id", patch(update_finding))
        .route("/api/v1/scans/:id/report", get(get_scan_report))
        // Billing & usage routes (spec #206).
        .route("/api/v1/billing/plans", get(billing_plans))
        .route("/api/v1/billing/usage", get(billing_usage))
        .route("/api/v1/billing/checkout", post(billing_checkout))
        .route("/api/v1/billing/portal", post(billing_portal))
        .route("/api/v1/webhooks/stripe", post(stripe_webhook))
        // Webhook & admin routes (spec #207).
        .route("/api/v1/webhooks", post(create_webhook).get(list_webhooks))
        .route("/api/v1/audit-logs", get(list_audit_logs))
        .route("/api/v1/admin/overview", get(admin_overview))
        .route("/api/v1/export", get(export_tenant))
        // Public security grader (spec #179).
        .route("/api/v1/public/security-grade", post(public_security_grader))
        // LLM models by provider (for service health checks)
        .route("/api/v1/llm/models", get(llm_models_by_provider))
        // Kali / offensive tool routes (spec #161).
        .route("/api/v1/kali/sync", post(kali_sync))
        .route("/api/v1/kali/install", post(kali_install))
        .route("/api/v1/kali/tools", get(kali_tools))
        .route("/api/v1/changelog", get(changelog))
        // ARTEX proxy routes (proxies to ARTEX backend on :8787).
        .route("/api/v1/artex/skills", get(artex_skills))
        .route("/api/v1/artex/status", get(artex_status))
        .route("/api/v1/artex/intercept", get(artex_intercept))
        .route("/api/v1/artex/traffic", get(artex_traffic))
        .route("/api/v1/artex/skills/load", post(artex_load_skill))
        .route("/api/v1/artex/run-skill", post(artex_run_skill))
        // Full ARTEX API proxy (all endpoints)
        .route("/api/v1/artex/health", get(artex_health))
        .route("/api/v1/artex/ready", get(artex_ready))
        .route("/api/v1/artex/stats", get(artex_stats))
        .route("/api/v1/artex/logs", get(artex_logs))
        .route("/api/v1/artex/logs/history", get(artex_logs_history))
        .route("/api/v1/artex/logs/stream", get(artex_logs_stream))
        .route("/api/v1/artex/tasks", get(artex_list_tasks).post(artex_create_task))
        .route("/api/v1/artex/tasks/{id}", get(artex_get_task))
        .route("/api/v1/artex/tasks/{id}/outcome", get(artex_task_outcome))
        .route("/api/v1/artex/tasks/{id}/lessons", get(artex_task_lessons))
        .route("/api/v1/artex/tasks/{id}/lessons/extract", post(artex_extract_lessons))
        .route("/api/v1/artex/tasks/{id}/intercept-rules", get(artex_list_intercept_rules).post(artex_create_intercept_rule))
        .route("/api/v1/artex/tasks/{id}/intercept-rules/{rid}", put(artex_update_intercept_rule).delete(artex_delete_intercept_rule))
        .route("/api/v1/artex/tasks/{id}/intercept-rules/{rid}/toggle", post(artex_toggle_intercept_rule))
        .route("/api/v1/artex/tasks/{id}/target-pins", get(artex_list_target_pins))
        .route("/api/v1/artex/tasks/{id}/target-pins/{pid}/revoke", post(artex_revoke_target_pin))
        .route("/api/v1/artex/tasks/{id}/credentials", get(artex_list_credentials).post(artex_add_credential))
        .route("/api/v1/artex/tasks/{id}/credentials/{cid}", delete(artex_delete_credential))
        .route("/api/v1/artex/tasks/{id}/archive", post(artex_archive_task))
        .route("/api/v1/artex/tasks/{id}/coverage", get(artex_task_coverage))
        .route("/api/v1/artex/tasks/{id}/coverage-graph", get(artex_task_coverage_graph))
        .route("/api/v1/artex/tasks/{id}/asset-refs", get(artex_task_asset_refs))
        .route("/api/v1/artex/tasks/{id}/assets", post(artex_attach_assets).delete(artex_detach_asset))
        .route("/api/v1/artex/tasks/{id}/intent-assets", get(artex_task_intent_assets))
        .route("/api/v1/artex/tasks/{id}/scope", get(artex_task_scope_list).post(artex_task_scope_add))
        .route("/api/v1/artex/tasks/{id}/scope/{sid}", delete(artex_task_scope_delete))
        .route("/api/v1/artex/tasks/{id}/goals", get(artex_list_goals).post(artex_add_goal))
        .route("/api/v1/artex/tasks/{id}/goals/{gid}", patch(artex_edit_goal).delete(artex_delete_goal))
        .route("/api/v1/artex/tasks/{id}/constraints", get(artex_list_constraints).post(artex_add_constraint))
        .route("/api/v1/artex/tasks/{id}/constraints/{cid}", patch(artex_edit_constraint).delete(artex_delete_constraint))
        .route("/api/v1/artex/tasks/{id}/control", post(artex_control_task))
        .route("/api/v1/artex/tasks/{id}/retarget", post(artex_retarget_task))
        .route("/api/v1/artex/tasks/{id}/extend", post(artex_extend_task))
        .route("/api/v1/artex/tasks/{id}/llm", put(artex_update_task_llm))
        .route("/api/v1/artex/tasks/{id}/llm/resolution", get(artex_task_llm_resolution))
        .route("/api/v1/artex/tasks/{id}/intents/{iid}/control", post(artex_control_intent))
        .route("/api/v1/artex/tasks/{id}/intents/{iid}/messages", post(artex_send_worker_message))
        .route("/api/v1/artex/tasks/{id}/intents/{iid}/rerun", post(artex_rerun_intent))
        .route("/api/v1/artex/tasks/{id}/intents/rerun-blocked", post(artex_rerun_blocked))
        .route("/api/v1/artex/task-categories", get(artex_list_categories).post(artex_create_category))
        .route("/api/v1/artex/task-categories/{id}", patch(artex_rename_category).delete(artex_delete_category))
        .route("/api/v1/artex/task-templates", get(artex_list_templates).post(artex_create_template))
        .route("/api/v1/artex/task-templates/{id}", patch(artex_update_template).delete(artex_delete_template))
        .route("/api/v1/artex/tasks/category/batch", post(artex_batch_update_category))
        .route("/api/v1/artex/tasks/control/batch", post(artex_batch_control))
        .route("/api/v1/artex/task-archives", get(artex_list_archives))
        .route("/api/v1/artex/task-archives/{id}", get(artex_get_archive))
        .route("/api/v1/artex/task-archives/{id}/restore", post(artex_restore_archive))
        .route("/api/v1/artex/task-archives/{id}", delete(artex_delete_archive))
        .route("/api/v1/artex/active", post(artex_set_active))
        .route("/api/v1/artex/llm", get(artex_get_llm).post(artex_set_llm))
        .route("/api/v1/artex/llm/test", post(artex_test_llm))
        .route("/api/v1/artex/assets", get(artex_list_assets).post(artex_insert_assets).delete(artex_delete_assets))
        .route("/api/v1/artex/assets/counts", get(artex_asset_counts))
        .route("/api/v1/artex/companies", get(artex_list_companies).post(artex_create_company))
        .route("/api/v1/artex/workspace/list", get(artex_ws_list))
        .route("/api/v1/artex/workspace/read", get(artex_ws_read))
        .route("/api/v1/artex/workspace/write", post(artex_ws_write))
        .route("/api/v1/artex/workspace/mkdir", post(artex_ws_mkdir))
        .route("/api/v1/artex/workspace/delete", delete(artex_ws_delete))
        .route("/api/v1/artex/workspace/download", get(artex_ws_download))
        .route("/api/v1/artex/workspace/upload", post(artex_ws_upload))
        .route("/api/v1/artex/auth/status", get(artex_auth_status))
        .route("/api/v1/artex/auth/init", post(artex_auth_init))
        .route("/api/v1/artex/auth/login", post(artex_auth_login))
        .route("/api/v1/artex/auth/change-password", post(artex_auth_change_password))
        .route("/api/v1/artex/side-questions/{requestID}/events", get(artex_side_events))
        .route("/api/v1/artex/side-questions/{requestID}/cancel", post(artex_cancel_side_request))
        // Finding traffic endpoints
        .route("/api/v1/artex/findings/{id}/traffic", get(artex_finding_traffic).post(artex_bind_finding_traffic))
        .route("/api/v1/artex/findings/{id}/traffic/{binding_id}", patch(artex_edit_finding_traffic).delete(artex_edit_finding_traffic))
        .route("/api/v1/artex/findings/{id}/traffic/order", put(artex_edit_finding_traffic))
        .route("/api/v1/artex/findings/{id}/traffic/{binding_id}/body", get(artex_finding_traffic_body))
        // Embedded Repositories routes
        .route("/api/v1/repos/embedded", get(list_embedded_repos).post(add_embedded_repo))
        .route("/api/v1/repos/embedded/:name", delete(remove_embedded_repo))
        // Tor Network routes
        .route("/api/v1/tor/status", get(tor_status))
        .route("/api/v1/tor/circuit/new", post(tor_new_circuit))
        .route("/api/v1/tor/circuit/current", get(tor_current_circuit))
        .route("/api/v1/tor/hidden-service/create", post(tor_create_hidden_service))
        .route("/api/v1/tor/hidden-service/list", get(tor_list_hidden_services))
        .route("/api/v1/tor/proxy/test", get(tor_test_proxy))
        .route("/api/v1/tor/config", get(tor_get_config))
        // Hermes AI Agent routes (spec #342).
        .merge(hermes_routes_router(state.clone()))
        // Static file serving for frontend (must be last for catch-all)
        .nest_service("/", ServeDir::new(web_dir).append_index_html_on_directories(true))
        .with_state(state)
}

// ----- Request/Response DTOs -----

#[derive(Debug, Deserialize)]
pub struct RegisterReq { pub email: String, pub password: String, pub tenant_name: Option<String>, pub tenant_slug: Option<String> }
#[derive(Debug, Deserialize)]
pub struct LoginReq { pub email: String, pub password: String }

// OAuth DTOs
#[derive(Debug, Serialize)]
pub struct OAuthProviderInfo {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct OAuthCallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

/* ---------------------------------------------------------------- */
/* Handlers                                                         */
/* ---------------------------------------------------------------- */

async fn healthz() -> impl IntoResponse {
    Json(ApiEnvelope::ok(serde_json::json!({ "ok": true }), crate::models::new_id()))
}

async fn readyz() -> impl IntoResponse {
    Json(ApiEnvelope::ok(serde_json::json!({ "ready": true }), crate::models::new_id()))
}

async fn status() -> impl IntoResponse {
    Json(ApiEnvelope::ok(serde_json::json!({ "status": "operational", "utc": utc_now() }), crate::models::new_id()))
}

async fn openapi_spec() -> impl IntoResponse {
    Json(serde_json::json!({ "openapi": "3.1.0", "info": { "title": "Wire Desk API", "version": "0.1.0" } }))
}

/// Public configuration endpoint for frontend.
/// Returns only non-sensitive configuration needed by the UI.
async fn public_config(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let config = &state.config;
    let mut oauth_providers = Vec::new();
    
    if config.github_client_id.is_some() { oauth_providers.push("github"); }
    if config.google_client_id.is_some() { oauth_providers.push("google"); }
    if config.gitlab_client_id.is_some() { oauth_providers.push("gitlab"); }
    if config.microsoft_client_id.is_some() { oauth_providers.push("microsoft"); }
    if config.slack_client_id.is_some() { oauth_providers.push("slack"); }
    if config.discord_client_id.is_some() { oauth_providers.push("discord"); }
    
    let json = json!({
        "env": config.env,
        "version": env!("CARGO_PKG_VERSION"),
        "apiBase": "/api/v1",
        "wsBase": "/ws",
        "hmsBridgeUrl": config.hermes_bridge_url,
        "artexAddr": config.artex_addr,
        "oauthProviders": oauth_providers,
        "googleClientId": config.google_client_id,
        "githubClientId": config.github_client_id,
        "gitlabClientId": config.gitlab_client_id,
        "microsoftClientId": config.microsoft_client_id,
        "slackClientId": config.slack_client_id,
        "discordClientId": config.discord_client_id,
        "features": {
            "hermesBridge": config.feature_hermes_bridge,
            "artexProxy": config.feature_artex_proxy,
            "kaliTools": config.feature_kali_tools,
            "aiCostTracking": config.feature_ai_cost_tracking,
            "securityScanners": config.feature_security_scanners,
            "publicRoutes": config.feature_public_routes,
            "billingEnforcement": config.feature_billing_enforcement,
        },
        "models": {
            "fast": config.model_fast,
            "strong": config.model_strong,
            "coding": config.model_coding,
            "reasoning": config.model_reasoning,
        },
        "llmProviders": {
            "openrouter": config.openrouter_api_key.is_some(),
            "nvidia_nim": config.nvidia_nim_api_key.is_some(),
            "gemini": config.gemini_api_key.is_some(),
            "vertex_ai": config.vertex_ai_project_id.is_some(),
            "deepseek": config.deepseek_api_key.is_some(),
            "anthropic": config.anthropic_api_key.is_some(),
            "openai": config.openai_api_key.is_some(),
            "xai": config.xai_api_key.is_some(),
            "zai": config.zai_api_key.is_some(),
            "local": true,
            "custom": config.custom_api_url.is_some(),
        },
        "securityTools": {
            "shodan": config.shodan_api_key.is_some(),
            "censys": config.censys_api_id.is_some(),
            "fofa": config.fofa_email.is_some(),
            "zoomeye": config.zoomeye_api_key.is_some(),
            "binaryedge": config.binaryedge_api_key.is_some(),
            "securitytrails": config.securitytrails_api_key.is_some(),
            "virustotal": config.virustotal_api_key.is_some(),
            "hybrid_analysis": config.hybrid_analysis_api_key.is_some(),
            "urlscan": config.urlscan_api_key.is_some(),
            "otx": config.otx_api_key.is_some(),
            "abuseipdb": config.abuseipdb_api_key.is_some(),
            "greynoise": config.greynoise_api_key.is_some(),
        },
        "browsing": {
            "browserless": config.browserless_url.is_some(),
            "firecrawl": config.firecrawl_api_key.is_some(),
        },
        "notifications": {
            "slack": config.slack_webhook_url.is_some(),
            "discord": config.discord_webhook_url.is_some(),
            "teams": config.teams_webhook_url.is_some(),
            "pagerduty": config.pagerduty_integration_key.is_some(),
            "opsgenie": config.opsgenie_api_key.is_some(),
        },
        "devTools": {
            "github": config.github_token.is_some(),
            "gitlab": config.gitlab_token.is_some(),
            "docker": config.docker_username.is_some(),
        },
        "sandbox": {
            "e2b": config.e2b_api_key.is_some(),
        },
        "stripe": config.stripe_publishable_key.is_some(),
    });
    
    Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response()
}

async fn auth_register(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<RegisterReq>,
) -> impl IntoResponse {
    let _ = (state, payload);
    Json(crate::models::ApiEnvelope::<()>::err(crate::error::ApiErrorBody { code: ErrorCode::InternalError, message: "auth not wired in this wave".into(), details: None }, crate::models::new_id()))
        .into_response()
}

async fn auth_login() -> impl IntoResponse {
    Json(ApiEnvelope::ok(serde_json::json!({ "token": "placeholder" }), crate::models::new_id()))
}

async fn auth_me() -> impl IntoResponse {
    Json(ApiEnvelope::ok(serde_json::json!({ "user": "placeholder" }), crate::models::new_id()))
}

/// List available OAuth providers.
async fn list_oauth_providers(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Json(ApiEnvelope::<Vec<OAuthProviderInfo>>::ok(vec![], crate::models::new_id())).into_response(),
    };
    let providers = tokio::task::spawn_blocking(move || -> WireResult<Vec<OAuthProviderInfo>> {
        let mut stmt = conn.prepare(
            "SELECT id, name FROM oauth_providers WHERE is_enabled = 1 ORDER BY id",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(OAuthProviderInfo {
                id: row.get(0)?,
                name: row.get(1)?,
            })
        })?;
        let mut result = Vec::new();
        for row in rows {
            result.push(row?);
        }
        Ok(result)
    })
    .await
    .unwrap_or_else(|_| Ok(vec![]));

    match providers {
        Ok(list) => Json(ApiEnvelope::ok(list, crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::<Vec<OAuthProviderInfo>>::ok(vec![], crate::models::new_id())).into_response(),
    }
}

/// Initiate OAuth flow for a provider.
async fn oauth_start(
    State(state): State<Arc<AppState>>,
    Path(provider_id): Path<String>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    // Get provider config from database
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Json(ApiEnvelope::<()>::err(
            crate::error::ApiErrorBody { code: ErrorCode::InternalError, message: "DB pool error".into(), details: None },
            crate::models::new_id(),
        )).into_response(),
    };
    let provider_id_for_db = provider_id.clone();
    let provider = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthProvider>> {
        let mut stmt = conn.prepare(
            "SELECT id, name, client_id, client_secret_hash, redirect_uri, auth_url, token_url, user_info_url, scopes_json FROM oauth_providers WHERE id = ? AND is_enabled = 1",
        )?;
        let mut rows = stmt.query_map([&provider_id_for_db], |row| {
            Ok(OAuthProvider {
                id: row.get(0)?,
                name: row.get(1)?,
                client_id: row.get(2)?,
                client_secret_hash: row.get(3)?,
                redirect_uri: row.get(4)?,
                auth_url: row.get(5)?,
                token_url: row.get(6)?,
                user_info_url: row.get(7)?,
                scopes_json: row.get(8)?,
                is_enabled: true,
                created_at: String::new(),
                updated_at: String::new(),
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let provider = match provider {
        Ok(Some(p)) => p,
        Ok(None) => {
            return Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody { code: ErrorCode::NotFound, message: "OAuth provider not found".into(), details: None },
                crate::models::new_id(),
            ))
            .into_response();
        }
        Err(e) => {
            return Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody { code: ErrorCode::InternalError, message: format!("DB error: {}", e), details: None },
                crate::models::new_id(),
            ))
            .into_response();
        }
    };

    // Get client secret from cached startup config (never read from env at request time).
    let client_secret = state
        .oauth_client_secrets
        .get(&provider_id.to_lowercase())
        .cloned()
        .ok_or_else(|| {
            Json(ApiEnvelope::<()>::err(
                crate::error::ApiErrorBody { code: ErrorCode::InternalError, message: "OAuth provider not configured (secret not loaded at startup)".into(), details: None },
                crate::models::new_id(),
            ))
            .into_response()
        })?;

    // Generate state token for CSRF protection
    let state_token = crate::auth::generate_oauth_state();
    let redirect_after = params.get("redirect_after").cloned().unwrap_or_else(|| "/".to_string());

    // Store state in database with expiry
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Json(ApiEnvelope::<()>::err(
            crate::error::ApiErrorBody { code: ErrorCode::InternalError, message: "DB pool error".into(), details: None },
            crate::models::new_id(),
        )).into_response(),
    };
    let state_id = crate::models::new_id();
    let expires_at = (Utc::now() + Duration::minutes(10)).format("%Y-%m-%dT%H:%M:%SZ").to_string();
    let state_token_for_store = state_token.clone();
    let provider_id_for_store = provider_id.clone();
    let redirect_after_for_store = redirect_after.clone();

    let store_result = tokio::task::spawn_blocking(move || -> WireResult<()> {
        conn.execute(
            "INSERT INTO oauth_states (id, state, provider_id, redirect_after, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            rusqlite::params![state_id, state_token_for_store, provider_id_for_store, redirect_after_for_store, expires_at, utc_now()],
        )?;
        Ok(())
    })
    .await;

    if store_result.is_err() {
        return Json(ApiEnvelope::<()>::err(
            crate::error::ApiErrorBody { code: ErrorCode::InternalError, message: "Failed to store OAuth state".into(), details: None },
            crate::models::new_id(),
        ))
        .into_response();
    }

    // Build OAuth config with client secret
    let scopes: Vec<String> = serde_json::from_str(&provider.scopes_json).unwrap_or_default();
    let oauth_config = OAuthProviderConfig {
        id: provider.id.clone(),
        name: provider.name.clone(),
        client_id: provider.client_id.clone(),
        client_secret,
        redirect_uri: provider.redirect_uri.clone(),
        auth_url: provider.auth_url.clone(),
        token_url: provider.token_url.clone(),
        user_info_url: provider.user_info_url.clone(),
        scopes,
    };

    // Redirect to provider's authorization URL
    let auth_url = oauth_config.auth_url(&state_token);
    Redirect::to(&auth_url).into_response()
}

/// Handle OAuth callback from provider.
async fn oauth_callback(
    State(state): State<Arc<AppState>>,
    Path(provider_id): Path<String>,
    Query(params): Query<OAuthCallbackQuery>,
) -> impl IntoResponse {
    // Check for OAuth error
    if let Some(error) = params.error {
        let msg = params.error_description.unwrap_or_else(|| error.clone());
        return Redirect::to(&format!("/?oauth_error={}", urlencoding::encode(&msg))).into_response();
    }

    let code = match params.code {
        Some(c) => c,
        None => return Redirect::to("/?oauth_error=missing_code").into_response(),
    };

    let state_token = match params.state {
        Some(s) => s,
        None => return Redirect::to("/?oauth_error=missing_state").into_response(),
    };

    // Verify and consume state token
    let conn = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let state_token_for_query = state_token.clone();
    let provider_id_for_query = provider_id.clone();
    let state_record = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthState>> {
        let mut stmt = conn.prepare(
            "SELECT id, state, provider_id, redirect_after, expires_at, created_at FROM oauth_states WHERE state = ? AND provider_id = ?",
        )?;
        let mut rows = stmt.query_map(rusqlite::params![&state_token_for_query, &provider_id_for_query], |row| {
            Ok(OAuthState {
                id: row.get(0)?,
                state: row.get(1)?,
                provider_id: row.get(2)?,
                redirect_after: row.get(3)?,
                expires_at: row.get(4)?,
                created_at: row.get(5)?,
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let state_record = match state_record {
        Ok(Some(s)) => s,
        Ok(None) => return Redirect::to("/?oauth_error=invalid_state").into_response(),
        Err(_) => return Redirect::to("/?oauth_error=db_error").into_response(),
    };

    // Check expiry
    let expires_at = chrono::DateTime::parse_from_rfc3339(&state_record.expires_at)
        .map(|dt| dt.with_timezone(&Utc))
        .unwrap_or_else(|_| Utc::now());
    if expires_at < Utc::now() {
        return Redirect::to("/?oauth_error=expired_state").into_response();
    }

    // Delete used state token
    let conn2 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let _ = tokio::task::spawn_blocking(move || -> WireResult<()> {
        conn2.execute("DELETE FROM oauth_states WHERE id = ?", rusqlite::params![state_record.id])?;
        Ok(())
    })
    .await;

    // Get provider config
    let conn3 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let provider_id_for_provider = provider_id.clone();
    let provider = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthProvider>> {
        let mut stmt = conn3.prepare(
            "SELECT id, name, client_id, client_secret_hash, redirect_uri, auth_url, token_url, user_info_url, scopes_json FROM oauth_providers WHERE id = ? AND is_enabled = 1",
        )?;
        let mut rows = stmt.query_map([&provider_id_for_provider], |row| {
            Ok(OAuthProvider {
                id: row.get(0)?,
                name: row.get(1)?,
                client_id: row.get(2)?,
                client_secret_hash: row.get(3)?,
                redirect_uri: row.get(4)?,
                auth_url: row.get(5)?,
                token_url: row.get(6)?,
                user_info_url: row.get(7)?,
                scopes_json: row.get(8)?,
                is_enabled: true,
                created_at: String::new(),
                updated_at: String::new(),
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let provider = match provider {
        Ok(Some(p)) => p,
        _ => return Redirect::to("/?oauth_error=provider_not_found").into_response(),
    };

    // Get client secret from cached startup config (never read from env at request time).
    let client_secret = match state.oauth_client_secrets.get(&provider_id.to_lowercase()) {
        Some(s) => s.clone(),
        None => return Redirect::to("/?oauth_error=provider_not_configured").into_response(),
    };

    // Build OAuth config
    let scopes: Vec<String> = serde_json::from_str(&provider.scopes_json).unwrap_or_default();
    let oauth_config = OAuthProviderConfig {
        id: provider.id.clone(),
        name: provider.name.clone(),
        client_id: provider.client_id.clone(),
        client_secret,
        redirect_uri: provider.redirect_uri.clone(),
        auth_url: provider.auth_url.clone(),
        token_url: provider.token_url.clone(),
        user_info_url: provider.user_info_url.clone(),
        scopes,
    };

    // Exchange code for token
    let token_response = match oauth_config.exchange_code(&code).await {
        Ok(t) => t,
        Err(e) => return Redirect::to(&format!("/?oauth_error={}", urlencoding::encode(&e.to_string()))).into_response(),
    };

    // Fetch user info
    let user_info = match oauth_config.fetch_user_info(&token_response.access_token).await {
        Ok(u) => u,
        Err(e) => return Redirect::to(&format!("/?oauth_error={}", urlencoding::encode(&e.to_string()))).into_response(),
    };

    // Check if OAuth account already exists
    let conn4 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let provider_id_for_account = provider_id.clone();
    let user_info_id_for_account = user_info.id.clone();
    let existing_account = tokio::task::spawn_blocking(move || -> WireResult<Option<OAuthAccount>> {
        let mut stmt = conn4.prepare(
            "SELECT id, user_id, provider_id, provider_user_id, email, name, avatar_url, access_token_hash, refresh_token_hash, token_expires_at, scope, created_at, updated_at FROM oauth_accounts WHERE provider_id = ? AND provider_user_id = ?",
        )?;
        let mut rows = stmt.query_map(rusqlite::params![&provider_id_for_account, &user_info_id_for_account], |row| {
            Ok(OAuthAccount {
                id: row.get(0)?,
                user_id: row.get(1)?,
                provider_id: row.get(2)?,
                provider_user_id: row.get(3)?,
                email: row.get(4)?,
                name: row.get(5)?,
                avatar_url: row.get(6)?,
                access_token_hash: row.get(7)?,
                refresh_token_hash: row.get(8)?,
                token_expires_at: row.get(9)?,
                scope: row.get(10)?,
                created_at: row.get(11)?,
                updated_at: row.get(12)?,
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let (user_id, _is_new_user) = match existing_account {
        Ok(Some(account)) => (account.user_id, false),
        _ => {
            // Create or find user by email
            let email = user_info.email.clone().unwrap_or_else(|| format!("{}@oauth.local", user_info.id));
            let conn5 = match state.db_pool.get() {
                Ok(c) => c,
                Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
            };
            let email_for_user = email.clone();
            let user = tokio::task::spawn_blocking(move || -> WireResult<Option<User>> {
                let mut stmt = conn5.prepare("SELECT id, tenant_id, email, role, password_hash, api_key_prefix, api_key_hash, is_active, created_at FROM users WHERE email = ?")?;
                let mut rows = stmt.query_map([&email_for_user], |row| {
                    Ok(User {
                        id: row.get(0)?,
                        tenant_id: row.get(1)?,
                        email: row.get(2)?,
                        role: row.get(3)?,
                        password_hash: row.get(4)?,
                        api_key_prefix: row.get(5)?,
                        api_key_hash: row.get(6)?,
                        is_active: row.get(7)?,
                        created_at: row.get(8)?,
                    })
                })?;
                Ok(rows.next().transpose()?)
            })
            .await
            .unwrap_or_else(|_| Ok(None));

            match user {
                Ok(Some(u)) => (u.id, false),
                _ => {
                    // Create new user with a placeholder password (OAuth-only user)
                    let new_user_id = crate::models::new_id();
                    let tenant_id = "tenant_demo_000000000001"; // Default demo tenant
                    let password_hash = crate::auth::Auth::hash_password(&format!("oauth_{}", crate::models::new_id())).unwrap_or_default();
                    let email_for_insert = email.clone();
                    let new_user_id_for_insert = new_user_id.clone();

                    let conn6 = match state.db_pool.get() {
                        Ok(c) => c,
                        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
                    };
                    let _ = tokio::task::spawn_blocking(move || -> WireResult<()> {
                        conn6.execute(
                            "INSERT INTO users (id, tenant_id, email, role, password_hash, api_key_prefix, api_key_hash, is_active, created_at) VALUES (?, ?, ?, 'viewer', ?, 'wd_live', '', 1, ?)",
                            rusqlite::params![new_user_id_for_insert, tenant_id, email_for_insert, password_hash, utc_now()],
                        )?;
                        Ok(())
                    })
                    .await;
                    (new_user_id, true)
                }
            }
        }
    };

    // Upsert OAuth account
    let access_token_hash = crate::auth::hash_oauth_secret(&token_response.access_token).unwrap_or_default();
    let refresh_token_hash = token_response.refresh_token.as_ref()
        .and_then(|rt| crate::auth::hash_oauth_secret(rt).ok())
        .unwrap_or_default();
    let token_expires_at = token_response.expires_in.map(|secs| {
        (Utc::now() + Duration::seconds(secs)).format("%Y-%m-%dT%H:%M:%SZ").to_string()
    });

    let conn7 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let user_id_for_oauth = user_id.clone();
    let provider_id_for_oauth = provider_id.clone();
    let user_info_id_for_oauth = user_info.id.clone();
    let user_info_email_for_oauth = user_info.email.clone();
    let user_info_name_for_oauth = user_info.get_name();
    let user_info_avatar_for_oauth = user_info.get_avatar();
    let access_token_hash_for_oauth = access_token_hash.clone();
    let refresh_token_hash_for_oauth = refresh_token_hash.clone();
    let token_expires_at_for_oauth = token_expires_at.clone();
    let scope_for_oauth = token_response.scope.clone();
    let _ = tokio::task::spawn_blocking(move || -> WireResult<()> {
        conn7.execute(
            "INSERT INTO oauth_accounts (id, user_id, provider_id, provider_user_id, email, name, avatar_url, access_token_hash, refresh_token_hash, token_expires_at, scope, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(provider_id, provider_user_id) DO UPDATE SET
                email = excluded.email,
                name = excluded.name,
                avatar_url = excluded.avatar_url,
                access_token_hash = excluded.access_token_hash,
                refresh_token_hash = excluded.refresh_token_hash,
                token_expires_at = excluded.token_expires_at,
                scope = excluded.scope,
                updated_at = excluded.updated_at",
            rusqlite::params![
                crate::models::new_id(),
                user_id_for_oauth,
                provider_id_for_oauth,
                user_info_id_for_oauth,
                user_info_email_for_oauth,
                user_info_name_for_oauth,
                user_info_avatar_for_oauth,
                access_token_hash_for_oauth,
                refresh_token_hash_for_oauth,
                token_expires_at_for_oauth,
                scope_for_oauth,
                utc_now(),
                utc_now(),
            ],
        )?;
        Ok(())
    })
    .await;

    // Issue JWT session token
    let conn8 = match state.db_pool.get() {
        Ok(c) => c,
        Err(_) => return Redirect::to("/?oauth_error=db_pool_error").into_response(),
    };
    let user_id_for_user = user_id.clone();
    let user = tokio::task::spawn_blocking(move || -> WireResult<Option<User>> {
        let mut stmt = conn8.prepare("SELECT id, tenant_id, email, role, password_hash, api_key_prefix, api_key_hash, is_active, created_at FROM users WHERE id = ?")?;
        let mut rows = stmt.query_map([&user_id_for_user], |row| {
            Ok(User {
                id: row.get(0)?,
                tenant_id: row.get(1)?,
                email: row.get(2)?,
                role: row.get(3)?,
                password_hash: row.get(4)?,
                api_key_prefix: row.get(5)?,
                api_key_hash: row.get(6)?,
                is_active: row.get(7)?,
                created_at: row.get(8)?,
            })
        })?;
        Ok(rows.next().transpose()?)
    })
    .await
    .unwrap_or_else(|_| Ok(None));

    let user = match user {
        Ok(Some(u)) => u,
        _ => return Redirect::to("/?oauth_error=user_not_found").into_response(),
    };

    let auth = Auth::new(&state.config.jwt_secret);
    let token = auth.issue_token(&user.id, &user.tenant_id, &user.email, &user.role).unwrap_or_default();

    // Redirect to frontend with token
    let redirect_url = state_record.redirect_after.unwrap_or_else(|| "/".to_string());
    let _separator = if redirect_url.contains('?') { "&" } else { "?" };
    let final_url = format!("{}?token={}", redirect_url, token);
    Redirect::to(&final_url).into_response()
}

/// Google PKCE token exchange endpoint (for frontend-initiated PKCE flow).
/// Frontend sends code + code_verifier, backend exchanges with Google using cached client_secret.
async fn google_token_exchange(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<GoogleTokenExchangeReq>,
) -> impl IntoResponse {
    let client_secret = match state.oauth_client_secrets.get("google") {
        Some(s) => s.clone(),
        None => {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: "Google OAuth not configured (client_secret not loaded at startup)".into(), details: None },
                crate::models::new_id()
            )).into_response();
        }
    };

    let redirect_uri = payload.redirect_uri.unwrap_or_else(|| format!("{}/api/v1/auth/callback/google", state.config.allowed_origins.first().unwrap_or(&"http://localhost:8080".to_string())));

    let params = [
        ("code", payload.code.as_str()),
        ("client_id", &state.config.google_client_id.as_deref().unwrap_or("")),
        ("client_secret", client_secret.as_str()),
        ("redirect_uri", redirect_uri.as_str()),
        ("grant_type", "authorization_code"),
        ("code_verifier", payload.code_verifier.as_str()),
    ];

    let client = reqwest::Client::new();
    let res = match client
        .post("https://oauth2.googleapis.com/token")
        .form(&params)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("Token exchange request failed: {}", e), details: None },
                crate::models::new_id()
            )).into_response();
        }
    };

    let status = res.status();
    let body: serde_json::Value = match res.json().await {
        Ok(b) => b,
        Err(e) => {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("Failed to parse token response: {}", e), details: None },
                crate::models::new_id()
            )).into_response();
        }
    };

    if !status.is_success() {
        let err_msg = body.get("error_description").and_then(|v| v.as_str()).unwrap_or("Token exchange failed").to_string();
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: err_msg, details: Some(body.to_string()) },
            crate::models::new_id()
        )).into_response();
    }

    Json(ApiEnvelope::ok(body, crate::models::new_id())).into_response()
}

/// Google token refresh endpoint.
async fn google_token_refresh(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<GoogleTokenRefreshReq>,
) -> impl IntoResponse {
    let client_secret = match state.oauth_client_secrets.get("google") {
        Some(s) => s.clone(),
        None => {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: "Google OAuth not configured".into(), details: None },
                crate::models::new_id()
            )).into_response();
        }
    };

    let params = [
        ("client_id", &state.config.google_client_id.as_deref().unwrap_or("")),
        ("client_secret", client_secret.as_str()),
        ("refresh_token", payload.refresh_token.as_str()),
        ("grant_type", "refresh_token"),
    ];

    let client = reqwest::Client::new();
    let res = match client
        .post("https://oauth2.googleapis.com/token")
        .form(&params)
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("Token refresh request failed: {}", e), details: None },
                crate::models::new_id()
            )).into_response();
        }
    };

    let status = res.status();
    let body: serde_json::Value = match res.json().await {
        Ok(b) => b,
        Err(e) => {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("Failed to parse token response: {}", e), details: None },
                crate::models::new_id()
            )).into_response();
        }
    };

    if !status.is_success() {
        let err_msg = body.get("error_description").and_then(|v| v.as_str()).unwrap_or("Token refresh failed").to_string();
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: err_msg, details: Some(body.to_string()) },
            crate::models::new_id()
        )).into_response();
    }

    Json(ApiEnvelope::ok(body, crate::models::new_id())).into_response()
}

#[derive(Debug, Deserialize)]
struct GoogleTokenExchangeReq {
    code: String,
    code_verifier: String,
    redirect_uri: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GoogleTokenRefreshReq {
    refresh_token: String,
}

// Add google_client_id to AppConfig for use in token exchange
// (This is a temporary workaround; ideally it would be in the config struct)
// We'll read it from env directly in the handler

async fn create_api_key() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn list_api_keys() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn delete_api_key() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }

async fn create_workspace() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn list_workspaces() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn get_workspace() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn update_workspace_scope() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }

async fn create_agent_run() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn list_agent_runs() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn get_agent_run() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn cancel_agent_run() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn stream_agent_run() -> impl IntoResponse {
    // SSE stream (spec #108): returns a single completed event placeholder.
    Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({ "stream": "sse endpoint; connect via /api/v1/agents/runs/:id/stream" }), crate::models::new_id()))
}

async fn create_scan() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn list_scans() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn get_scan() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn list_findings() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn update_finding() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn get_scan_report() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }

async fn billing_plans() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn billing_usage() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn billing_checkout() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn billing_portal() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn stripe_webhook() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({ "received": true }), crate::models::new_id())) }

async fn create_webhook() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn list_webhooks() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn list_audit_logs() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }
async fn admin_overview() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn export_tenant() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }
async fn public_security_grader() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({}), crate::models::new_id())) }

/// Get available LLM models by provider (for service health checks)
async fn llm_models_by_provider(
    State(state): State<Arc<AppState>>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let provider = params.get("provider").map(|s| s.as_str()).unwrap_or("");
    let config = &state.config;
    
    let models = match provider {
        "openrouter" if config.openrouter_api_key.is_some() => {
            vec!["openrouter/auto", "openrouter/anthropic/claude-3.5-sonnet", "openrouter/google/gemini-pro-1.5", "openrouter/deepseek/deepseek-coder", "openrouter/meta-llama/llama-3.1-405b"]
        }
        "nim" if config.nvidia_nim_api_key.is_some() => {
            vec!["nim/nvidia/nemotron-3-ultra", "nim/nvidia/llama-3.1-nemotron-70b", "nim/meta/llama-3.1-405b-instruct"]
        }
        "gemini" if config.gemini_api_key.is_some() => {
            vec!["gemini-1.5-pro", "gemini-1.5-flash", "gemini-1.0-pro"]
        }
        "vertex_ai" if config.vertex_ai_project_id.is_some() => {
            vec!["gemini-1.5-pro-001", "gemini-1.5-flash-001", "claude-3-5-sonnet@20240620"]
        }
        "deepseek" if config.deepseek_api_key.is_some() => {
            vec!["deepseek-chat", "deepseek-coder"]
        }
        "anthropic" if config.anthropic_api_key.is_some() => {
            vec!["claude-3-5-sonnet-20241022", "claude-3-5-haiku-20241022", "claude-3-opus-20240229"]
        }
        "openai" if config.openai_api_key.is_some() => {
            vec!["gpt-4o", "gpt-4o-mini", "gpt-4-turbo", "o1-preview", "o1-mini"]
        }
        "xai" if config.xai_api_key.is_some() => {
            vec!["grok-2", "grok-2-mini", "grok-1"]
        }
        "zai" if config.zai_api_key.is_some() => {
            vec!["glm-4", "glm-4-air", "glm-4-flash"]
        }
        "local" => {
            vec!["ollama/llama3.1", "ollama/codellama", "ollama/mistral", "lmstudio/local-model"]
        }
        "custom" if config.custom_api_url.is_some() => {
            vec!["custom/model"]
        }
        _ => vec![],
    };
    
    Json(ApiEnvelope::ok(serde_json::json!({ "provider": provider, "models": models }), crate::models::new_id())).into_response()
}

async fn changelog() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }

// ----- Kali / offensive tool handlers -----

#[derive(Debug, Deserialize)]
pub struct KaliInstallReq { pub tool: String }

#[derive(Debug, Deserialize)]
pub struct KaliSyncReq { pub force: Option<bool> }

async fn kali_sync(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Json(_payload): Json<KaliSyncReq>,
) -> impl IntoResponse {
    let repo = crate::repository::Repository::new(&state.config.db_path);
    let manager = crate::kali::KaliManager::new(repo);
    match manager.load_catalog() {
        Ok(catalog) => {
            let total: usize = catalog.0.values().map(|v| v.len()).sum();
            match manager.sync_catalog(&catalog) {
                Ok(count) => Json(ApiEnvelope::ok(serde_json::json!({ "synced": count, "total_in_catalog": total }), crate::models::new_id())).into_response(),
                Err(e) => Json(ApiEnvelope::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None }, crate::models::new_id())).into_response(),
            }
        }
        Err(e) => Json(ApiEnvelope::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None }, crate::models::new_id())).into_response(),
    }
}

async fn kali_install(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<KaliInstallReq>,
) -> impl IntoResponse {
    let repo = crate::repository::Repository::new(&state.config.db_path);
    let manager = crate::kali::KaliManager::new(repo);
    match manager.install_tool(&payload.tool) {
        Ok(install) => Json(ApiEnvelope::ok(install, crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None }, crate::models::new_id())).into_response(),
    }
}

// ----- ARTEX proxy handlers -----

async fn artex_skills(
    Extension(auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/skills").await
}

async fn artex_status(
    Extension(auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/health").await
}

async fn artex_intercept(
    Extension(auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/intercept/status").await
}

async fn artex_traffic(
    Extension(auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    proxy_artex("/api/traffic/status").await
}

#[derive(Debug, Deserialize)]
struct ArtexLoadSkillReq { pub skill: String }

async fn artex_load_skill(
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<ArtexLoadSkillReq>,
) -> impl IntoResponse {
    let artex_path = std::env::var("ARTEX_PATH").unwrap_or_else(|_| "./artex".to_string());
    let hermes_home = std::env::var("HERMES_HOME").unwrap_or_else(|_| {
        dirs::home_dir().map(|p| p.join(".hermes")).unwrap_or_default().to_string_lossy().to_string()
    });
    
    let src_path = std::path::Path::new(&artex_path).join("skills").join(&payload.skill);
    let dst_path = std::path::Path::new(&hermes_home).join("skills").join(&payload.skill);
    
    if !src_path.exists() {
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::NotFound, message: format!("Skill not found: {}", payload.skill), details: None },
            crate::models::new_id()
        )).into_response();
    }
    
    if dst_path.exists() {
        let _ = std::fs::remove_dir_all(&dst_path);
    }
    
    match std::fs::create_dir_all(&dst_path) {
        Ok(_) => {
            // Copy skill directory recursively
            if let Err(e) = copy_dir_all(&src_path, &dst_path) {
                return Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None },
                    crate::models::new_id()
                )).into_response();
            }
            Json(ApiEnvelope::ok(serde_json::json!({ "success": true, "message": format!("Loaded ARTEX skill: {}", payload.skill) }), crate::models::new_id())).into_response()
        }
        Err(e) => Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

#[derive(Debug, Deserialize)]
struct ArtexRunSkillReq { pub skill: String, pub args: Option<String> }

async fn artex_run_skill(
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<ArtexRunSkillReq>,
) -> impl IntoResponse {
    let mut args = vec!["hermes".to_string(), "skill".to_string(), "run".to_string(), payload.skill];
    if let Some(skill_args) = payload.args {
        args.extend(skill_args.split_whitespace().map(|s| s.to_string()));
    }
    
    let output = (|| -> crate::error::WireResult<(Option<i32>, String)> {
        let child = std::process::Command::new(&args[0])
            .args(&args[1..])
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| crate::error::WireError::External(format!("spawn {}: {e}", args[0])))?;
        let result = child
            .wait_with_output()
            .map_err(|e| crate::error::WireError::External(format!("wait {}: {e}", args[0])))?;
        let code = result.status.code();
        let combined = format!(
            "{}{}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        Ok((code, combined))
    })();
    
    match output {
        Ok((exit_code, combined)) => Json(ApiEnvelope::ok(serde_json::json!({ "success": exit_code == Some(0), "output": combined, "exit_code": exit_code }), crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None }, crate::models::new_id())).into_response(),
    }
}

async fn proxy_artex(path: &str) -> impl IntoResponse {
    let artex_addr = std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);
    
    let client = reqwest::Client::new();
    match client.get(&url).timeout(std::time::Duration::from_secs(10)).send().await {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response(),
                    Err(_) => Json(ApiEnvelope::ok(serde_json::json!({ "raw": body }), crate::models::new_id())).into_response(),
                }
            } else {
                Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX returned {}", status), details: Some(body) },
                    crate::models::new_id()
                )).into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX unreachable: {}", e), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

async fn proxy_artex_post(path: &str, body: serde_json::Value) -> impl IntoResponse {
    let artex_addr = std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);
    
    let client = reqwest::Client::new();
    match client.post(&url).json(&body).timeout(std::time::Duration::from_secs(30)).send().await {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response(),
                    Err(_) => Json(ApiEnvelope::ok(serde_json::json!({ "raw": body }), crate::models::new_id())).into_response(),
                }
            } else {
                Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX returned {}", status), details: Some(body) },
                    crate::models::new_id()
                )).into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX unreachable: {}", e), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

async fn proxy_artex_patch(path: &str, body: serde_json::Value) -> impl IntoResponse {
    let artex_addr = std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);
    
    let client = reqwest::Client::new();
    match client.patch(&url).json(&body).timeout(std::time::Duration::from_secs(30)).send().await {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response(),
                    Err(_) => Json(ApiEnvelope::ok(serde_json::json!({ "raw": body }), crate::models::new_id())).into_response(),
                }
            } else {
                Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX returned {}", status), details: Some(body) },
                    crate::models::new_id()
                )).into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX unreachable: {}", e), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

async fn proxy_artex_delete(path: &str) -> impl IntoResponse {
    let artex_addr = std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);
    
    let client = reqwest::Client::new();
    match client.delete(&url).timeout(std::time::Duration::from_secs(10)).send().await {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response(),
                    Err(_) => Json(ApiEnvelope::ok(serde_json::json!({ "raw": body }), crate::models::new_id())).into_response(),
                }
            } else {
                Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX returned {}", status), details: Some(body) },
                    crate::models::new_id()
                )).into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX unreachable: {}", e), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

async fn proxy_artex_put(path: &str, body: serde_json::Value) -> impl IntoResponse {
    let artex_addr = std::env::var("ARTEX_ADDR").unwrap_or_else(|_| "http://127.0.0.1:8787".to_string());
    let url = format!("{}{}", artex_addr.trim_end_matches('/'), path);
    
    let client = reqwest::Client::new();
    match client.put(&url).json(&body).timeout(std::time::Duration::from_secs(30)).send().await {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            if status.is_success() {
                match serde_json::from_str::<serde_json::Value>(&body) {
                    Ok(json) => Json(ApiEnvelope::ok(json, crate::models::new_id())).into_response(),
                    Err(_) => Json(ApiEnvelope::ok(serde_json::json!({ "raw": body }), crate::models::new_id())).into_response(),
                }
            } else {
                Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX returned {}", status), details: Some(body) },
                    crate::models::new_id()
                )).into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("ARTEX unreachable: {}", e), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

// ============================================================
// ARTEX Proxy Handlers (all endpoints)
// ============================================================

async fn artex_health(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/health").await }
async fn artex_ready(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/ready").await }
async fn artex_stats(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/stats").await }
async fn artex_logs(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/logs").await }
async fn artex_logs_history(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/logs/history").await }
async fn artex_logs_stream(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/logs/stream").await }

async fn artex_list_tasks(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/tasks").await }
async fn artex_create_task(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/tasks", payload).await }
async fn artex_get_task(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}", id)).await }
async fn artex_task_outcome(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/outcome", id)).await }
async fn artex_task_lessons(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/lessons", id)).await }
async fn artex_extract_lessons(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/lessons/extract", id), payload).await }

async fn artex_list_intercept_rules(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/intercept-rules", id)).await }
async fn artex_create_intercept_rule(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/intercept-rules", id), payload).await }
async fn artex_update_intercept_rule(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, rid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_put(&format!("/api/tasks/{}/intercept-rules/{}", id, rid), payload).await }
async fn artex_delete_intercept_rule(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, rid)): Path<(String, String)>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/tasks/{}/intercept-rules/{}", id, rid)).await }
async fn artex_toggle_intercept_rule(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, rid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/intercept-rules/{}/toggle", id, rid), payload).await }

async fn artex_list_target_pins(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/target-pins", id)).await }
async fn artex_revoke_target_pin(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, pid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/target-pins/{}/revoke", id, pid), payload).await }

async fn artex_list_credentials(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/credentials", id)).await }
async fn artex_add_credential(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/credentials", id), payload).await }
async fn artex_delete_credential(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, cid)): Path<(String, String)>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/tasks/{}/credentials/{}", id, cid)).await }

async fn artex_archive_task(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/archive", id), payload).await }

async fn artex_task_coverage(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/coverage", id)).await }
async fn artex_task_coverage_graph(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/coverage-graph", id)).await }

async fn artex_task_asset_refs(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/asset-refs", id)).await }
async fn artex_attach_assets(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/assets", id), payload).await }
async fn artex_detach_asset(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, asset_id)): Path<(String, String)>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/tasks/{}/assets/{}", id, asset_id)).await }

async fn artex_task_intent_assets(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/intent-assets", id)).await }

async fn artex_task_scope_list(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/scope", id)).await }
async fn artex_task_scope_add(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/scope", id), payload).await }
async fn artex_task_scope_delete(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, sid)): Path<(String, String)>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/tasks/{}/scope/{}", id, sid)).await }

async fn artex_list_goals(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/goals", id)).await }
async fn artex_add_goal(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/goals", id), payload).await }
async fn artex_edit_goal(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, gid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_patch(&format!("/api/tasks/{}/goals/{}", id, gid), payload).await }
async fn artex_delete_goal(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, gid)): Path<(String, String)>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/tasks/{}/goals/{}", id, gid)).await }

async fn artex_list_constraints(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/constraints", id)).await }
async fn artex_add_constraint(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/constraints", id), payload).await }
async fn artex_edit_constraint(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, cid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_patch(&format!("/api/tasks/{}/constraints/{}", id, cid), payload).await }
async fn artex_delete_constraint(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, cid)): Path<(String, String)>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/tasks/{}/constraints/{}", id, cid)).await }

async fn artex_control_task(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/control", id), payload).await }
async fn artex_retarget_task(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/retarget", id), payload).await }
async fn artex_extend_task(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/extend", id), payload).await }

async fn artex_update_task_llm(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_put(&format!("/api/tasks/{}/llm", id), payload).await }
async fn artex_task_llm_resolution(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/tasks/{}/llm/resolution", id)).await }

async fn artex_control_intent(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, iid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/intents/{}/control", id, iid), payload).await }
async fn artex_send_worker_message(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, iid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/intents/{}/messages", id, iid), payload).await }
async fn artex_rerun_intent(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, iid)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/intents/{}/rerun", id, iid), payload).await }
async fn artex_rerun_blocked(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/tasks/{}/intents/rerun-blocked", id), payload).await }

async fn artex_list_categories(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/task-categories").await }
async fn artex_create_category(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/task-categories", payload).await }
async fn artex_rename_category(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_patch(&format!("/api/task-categories/{}", id), payload).await }
async fn artex_delete_category(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/task-categories/{}", id)).await }

async fn artex_list_templates(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/task-templates").await }
async fn artex_create_template(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/task-templates", payload).await }
async fn artex_update_template(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_patch(&format!("/api/task-templates/{}", id), payload).await }
async fn artex_delete_template(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/task-templates/{}", id)).await }

async fn artex_batch_update_category(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/tasks/category/batch", payload).await }
async fn artex_batch_control(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/tasks/control/batch", payload).await }

async fn artex_list_archives(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/task-archives").await }
async fn artex_get_archive(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/task-archives/{}", id)).await }
async fn artex_restore_archive(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/task-archives/{}/restore", id), payload).await }
async fn artex_delete_archive(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex_delete(&format!("/api/task-archives/{}", id)).await }

async fn artex_set_active(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/active", payload).await }

async fn artex_get_llm(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/llm").await }
async fn artex_set_llm(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/llm", payload).await }
async fn artex_test_llm(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/llm/test", payload).await }

async fn artex_list_assets(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/assets").await }
async fn artex_insert_assets(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/assets", payload).await }
async fn artex_delete_assets(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/assets", payload).await } // DELETE with body
async fn artex_asset_counts(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/assets/counts").await }

async fn artex_list_companies(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/companies").await }
async fn artex_create_company(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/companies", payload).await }

async fn artex_ws_list(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/workspace/list").await }
async fn artex_ws_read(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Query(params): Query<HashMap<String, String>>) -> impl IntoResponse { 
    let path = params.get("path").map(|p| format!("/api/workspace/read?path={}", p)).unwrap_or_else(|| "/api/workspace/read".to_string());
    proxy_artex(&path).await 
}
async fn artex_ws_write(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/workspace/write", payload).await }
async fn artex_ws_mkdir(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/workspace/mkdir", payload).await }
async fn artex_ws_delete(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/workspace/delete", payload).await }
async fn artex_ws_download(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Query(params): Query<HashMap<String, String>>) -> impl IntoResponse { 
    let path = params.get("path").map(|p| format!("/api/workspace/download?path={}", p)).unwrap_or_else(|| "/api/workspace/download".to_string());
    proxy_artex(&path).await 
}
async fn artex_ws_upload(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/workspace/upload", payload).await }

async fn artex_auth_status(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>) -> impl IntoResponse { proxy_artex("/api/auth/status").await }
async fn artex_auth_init(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/auth/init", payload).await }
async fn artex_auth_login(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/auth/login", payload).await }
async fn artex_auth_change_password(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post("/api/auth/change-password", payload).await }

async fn artex_side_events(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(request_id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/side-questions/{}/events", request_id)).await }
async fn artex_cancel_side_request(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(request_id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/side-questions/{}/cancel", request_id), payload).await }

async fn artex_finding_traffic(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>) -> impl IntoResponse { proxy_artex(&format!("/api/findings/{}/traffic", id)).await }
async fn artex_bind_finding_traffic(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path(id): Path<String>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_post(&format!("/api/findings/{}/traffic", id), payload).await }
async fn artex_edit_finding_traffic(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, binding_id)): Path<(String, String)>, Json(payload): Json<serde_json::Value>) -> impl IntoResponse { proxy_artex_patch(&format!("/api/findings/{}/traffic/{}", id, binding_id), payload).await }
async fn artex_finding_traffic_body(State(state): State<Arc<AppState>>, Extension(_auth): Extension<crate::middleware::AuthContext>, Path((id, binding_id)): Path<(String, String)>) -> impl IntoResponse { proxy_artex(&format!("/api/findings/{}/traffic/{}/body", id, binding_id)).await }

fn copy_dir_all(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        if ty.is_dir() {
            copy_dir_all(&entry.path(), &dst.join(entry.file_name()))?;
        } else {
            std::fs::copy(entry.path(), dst.join(entry.file_name()))?;
        }
    }
    Ok(())
}

// ----- Embedded Repositories handlers -----

#[derive(Debug, Deserialize)]
struct AddEmbeddedRepoReq {
    name: String,
    url: String,
}

async fn list_embedded_repos(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let repos = &state.config.embedded_repos;
    let repo_list: Vec<serde_json::Value> = repos.iter()
        .map(|(name, url)| json!({ "name": name, "url": url }))
        .collect();
    Json(ApiEnvelope::ok(json!({ "repos": repo_list }), crate::models::new_id())).into_response()
}

async fn add_embedded_repo(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<AddEmbeddedRepoReq>,
) -> impl IntoResponse {
    // In a real implementation, this would persist to config file or database
    // For now, return success but note it's not persisted
    Json(ApiEnvelope::ok(
        json!({ 
            "success": true, 
            "message": "Repository added (requires config persistence to survive restart)",
            "repo": { "name": payload.name, "url": payload.url }
        }),
        crate::models::new_id()
    )).into_response()
}

async fn remove_embedded_repo(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(name): Path<String>,
) -> impl IntoResponse {
    // In a real implementation, this would persist to config file or database
    Json(ApiEnvelope::ok(
        json!({ 
            "success": true, 
            "message": "Repository removed (requires config persistence to survive restart)",
            "name": name
        }),
        crate::models::new_id()
    )).into_response()
}

// ----- Tor Network handlers -----

async fn tor_status(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::ok(json!({ "enabled": false, "message": "Tor not enabled (set WIREDESK_TOR_ENABLED=true)" }), crate::models::new_id())).into_response();
    }
    
    // Test Tor connection via SOCKS5
    let proxy = &state.config.tor_socks5_proxy;
    let client = reqwest::Client::builder()
        .proxy(reqwest::Proxy::all(&format!("socks5://{}", proxy)).ok())
        .timeout(std::time::Duration::from_secs(10))
        .build();
    
    let (connected, ip, circuit) = match client {
        Ok(c) => {
            match c.get("https://check.torproject.org/api/ip").send().await {
                Ok(resp) => {
                    if resp.status().is_success() {
                        let body: serde_json::Value = resp.json().await.unwrap_or_default();
                        let is_tor = body.get("IsTor").and_then(|v| v.as_bool()).unwrap_or(false);
                        let ip = body.get("IP").and_then(|v| v.as_str()).unwrap_or("unknown");
                        (is_tor, ip, None)
                    } else {
                        (false, "unknown", None)
                    }
                }
                Err(_) => (false, "unreachable", None),
            }
        }
        Err(_) => (false, "client_error", None),
    };
    
    Json(ApiEnvelope::ok(json!({
        "enabled": true,
        "connected": connected,
        "proxy": proxy,
        "exit_ip": ip,
        "control_port": state.config.tor_control_port,
        "onion_service_dir": state.config.tor_onion_service_dir,
        "circuit_timeout_ms": state.config.tor_circuit_timeout_ms,
        "new_circuit_period_secs": state.config.tor_new_circuit_period_secs,
        "enforce_onion_only": state.config.tor_enforce_onion_only,
        "use_bridges": state.config.tor_use_bridges,
        "client_only": state.config.tor_client_only,
    }), crate::models::new_id())).into_response()
}

async fn tor_new_circuit(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::BadRequest, message: "Tor not enabled".into(), details: None },
            crate::models::new_id()
        )).into_response();
    }
    
    // Send NEWNYM signal via control port
    use std::net::TcpStream;
    use std::io::{Write, BufRead, BufReader};
    use std::time::Duration;
    
    let control_addr = format!("127.0.0.1:{}", state.config.tor_control_port);
    let mut stream = match TcpStream::connect_timeout(&control_addr.parse().unwrap(), Duration::from_secs(5)) {
        Ok(s) => s,
        Err(e) => return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("Control port connection failed: {}", e), details: None },
            crate::models::new_id()
        )).into_response(),
    };
    
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(5))).ok();
    
    // Authenticate
    if let Some(password) = &state.config.tor_control_password {
        let auth_cmd = format!("AUTHENTICATE \"{}\"\r\n", password);
        stream.write_all(auth_cmd.as_bytes()).ok();
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        reader.read_line(&mut line).ok();
        if !line.starts_with("250") {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::Unauthorized, message: "Control port authentication failed".into(), details: None },
                crate::models::new_id()
            )).into_response();
        }
    } else {
        let auth_cmd = "AUTHENTICATE\r\n";
        stream.write_all(auth_cmd.as_bytes()).ok();
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        reader.read_line(&mut line).ok();
        if !line.starts_with("250") {
            // Try cookie auth
            stream.write_all(b"AUTHENTICATE\r\n").ok();
            let mut line = String::new();
            reader.read_line(&mut line).ok();
            if !line.starts_with("250") {
                return Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::Unauthorized, message: "Control port authentication failed".into(), details: None },
                    crate::models::new_id()
                )).into_response();
            }
        }
    }
    
    // Send NEWNYM
    stream.write_all(b"SIGNAL NEWNYM\r\n").ok();
    let mut reader = BufReader::new(&stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok();
    
    if line.starts_with("250") {
        Json(ApiEnvelope::ok(json!({ "success": true, "message": "New Tor circuit requested" }), crate::models::new_id())).into_response()
    } else {
        Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("NEWNYM failed: {}", line), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

async fn tor_current_circuit(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::BadRequest, message: "Tor not enabled".into(), details: None },
            crate::models::new_id()
        )).into_response();
    }
    
    // Get current circuit info via control port
    use std::net::TcpStream;
    use std::io::{Write, BufRead, BufReader};
    use std::time::Duration;
    
    let control_addr = format!("127.0.0.1:{}", state.config.tor_control_port);
    let mut stream = match TcpStream::connect_timeout(&control_addr.parse().unwrap(), Duration::from_secs(5)) {
        Ok(s) => s,
        Err(e) => return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("Control port connection failed: {}", e), details: None },
            crate::models::new_id()
        )).into_response(),
    };
    
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(5))).ok();
    
    // Authenticate
    if let Some(password) = &state.config.tor_control_password {
        let auth_cmd = format!("AUTHENTICATE \"{}\"\r\n", password);
        stream.write_all(auth_cmd.as_bytes()).ok();
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        reader.read_line(&mut line).ok();
        if !line.starts_with("250") {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::Unauthorized, message: "Control port authentication failed".into(), details: None },
                crate::models::new_id()
            )).into_response();
        }
    } else {
        stream.write_all(b"AUTHENTICATE\r\n").ok();
        let mut reader = BufReader::new(&stream);
        let mut line = String::new();
        reader.read_line(&mut line).ok();
        if !line.starts_with("250") {
            return Json(ApiEnvelope::err(
                crate::error::ApiErrorBody { code: crate::error::ErrorCode::Unauthorized, message: "Control port authentication failed".into(), details: None },
                crate::models::new_id()
            )).into_response();
        }
    }
    
    // Get circuit info
    stream.write_all(b"GETINFO circuit-status\r\n").ok();
    let mut reader = BufReader::new(&stream);
    let mut circuits = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).is_err() || line.trim() == "." || line.starts_with("250") {
            break;
        }
        if !line.trim().is_empty() {
            circuits.push(line.trim().to_string());
        }
    }
    
    Json(ApiEnvelope::ok(json!({ "circuits": circuits }), crate::models::new_id())).into_response()
}

async fn tor_create_hidden_service(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<serde_json::Value>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::BadRequest, message: "Tor not enabled".into(), details: None },
            crate::models::new_id()
        )).into_response();
    }
    
    // This would use the control port to create an onion service
    // For now, return a placeholder response
    Json(ApiEnvelope::ok(json!({
        "success": true,
        "message": "Hidden service creation requires Tor control port with proper permissions",
        "requested_config": payload,
        "note": "Set WIREDESK_TOR_ONION_SERVICE_DIR and ensure Tor has write access"
    }), crate::models::new_id())).into_response()
}

async fn tor_list_hidden_services(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::BadRequest, message: "Tor not enabled".into(), details: None },
            crate::models::new_id()
        )).into_response();
    }
    
    // List onion services from the service directory
    if let Some(dir) = &state.config.tor_onion_service_dir {
        let path = std::path::Path::new(dir);
        if path.exists() {
            let entries: Vec<_> = std::fs::read_dir(path)
                .map(|entries| {
                    entries.filter_map(|e| e.ok())
                        .filter(|e| e.file_type().map(|ft| ft.is_dir()).unwrap_or(false))
                        .map(|e| e.file_name().to_string_lossy().to_string())
                        .collect()
                })
                .unwrap_or_default();
            Json(ApiEnvelope::ok(json!({ "hidden_services": entries }), crate::models::new_id())).into_response()
        } else {
            Json(ApiEnvelope::ok(json!({ "hidden_services": [] }), crate::models::new_id())).into_response()
        }
    } else {
        Json(ApiEnvelope::ok(json!({ "hidden_services": [], "message": "No onion service directory configured" }), crate::models::new_id())).into_response()
    }
}

async fn tor_test_proxy(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    if !state.config.tor_enabled {
        return Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::BadRequest, message: "Tor not enabled".into(), details: None },
            crate::models::new_id()
        )).into_response();
    }
    
    let proxy = &state.config.tor_socks5_proxy;
    let start = std::time::Instant::now();
    
    let client = reqwest::Client::builder()
        .proxy(reqwest::Proxy::all(&format!("socks5://{}", proxy)).ok())
        .timeout(std::time::Duration::from_secs(15))
        .build();
    
    match client {
        Ok(c) => {
            match c.get("https://httpbin.org/ip").send().await {
                Ok(resp) => {
                    let elapsed = start.elapsed().as_millis();
                    if resp.status().is_success() {
                        let body: serde_json::Value = resp.json().await.unwrap_or_default();
                        Json(ApiEnvelope::ok(json!({
                            "success": true,
                            "latency_ms": elapsed,
                            "exit_ip": body.get("origin").and_then(|v| v.as_str()).unwrap_or("unknown"),
                            "proxy": proxy
                        }), crate::models::new_id())).into_response()
                    } else {
                        Json(ApiEnvelope::err(
                            crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("HTTP {}", resp.status()), details: None },
                            crate::models::new_id()
                        )).into_response()
                    }
                }
                Err(e) => Json(ApiEnvelope::err(
                    crate::error::ApiErrorBody { code: crate::error::ErrorCode::UpstreamError, message: format!("Request failed: {}", e), details: None },
                    crate::models::new_id()
                )).into_response()
            }
        }
        Err(e) => Json(ApiEnvelope::err(
            crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: format!("Client build failed: {}", e), details: None },
            crate::models::new_id()
        )).into_response()
    }
}

async fn tor_get_config(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    Json(ApiEnvelope::ok(json!({
        "enabled": state.config.tor_enabled,
        "socks5_proxy": state.config.tor_socks5_proxy,
        "control_port": state.config.tor_control_port,
        "has_control_password": state.config.tor_control_password.is_some(),
        "onion_service_dir": state.config.tor_onion_service_dir,
        "circuit_timeout_ms": state.config.tor_circuit_timeout_ms,
        "new_circuit_period_secs": state.config.tor_new_circuit_period_secs,
        "enforce_onion_only": state.config.tor_enforce_onion_only,
        "bridge_lines_count": state.config.tor_bridge_lines.len(),
        "entry_nodes": state.config.tor_entry_nodes,
        "exit_nodes": state.config.tor_exit_nodes,
        "exclude_nodes": state.config.tor_exclude_nodes,
        "strict_nodes": state.config.tor_strict_nodes,
        "use_bridges": state.config.tor_use_bridges,
        "client_only": state.config.tor_client_only,
        "avoid_disk_writes": state.config.tor_avoid_disk_writes,
        "safe_logging": state.config.tor_safe_logging,
    }), crate::models::new_id())).into_response()
}

// ----- Kali / offensive tool handlers -----

async fn kali_tools(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let repo = crate::repository::Repository::new(&state.config.db_path);
    let manager = crate::kali::KaliManager::new(repo);
    match manager.list_tools() {
        Ok(tools) => Json(ApiEnvelope::ok(tools, crate::models::new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::err(crate::error::ApiErrorBody { code: crate::error::ErrorCode::InternalError, message: e.to_string(), details: None }, crate::models::new_id())).into_response(),
    }
}

// Handlers returning `Json(ApiEnvelope<...>)` default to 200 OK. For error
// status codes, return `(StatusCode, Json(ApiEnvelope<...>))` tuples instead.

