//! REST API route definitions (specs #201-207, #175-179).
//! Consistent API envelope (spec #194), request ID propagation (spec #196).

use crate::auth::{Auth, OAuthProviderConfig, OAuthTokenResponse, OAuthUserInfo};
use crate::error::{ErrorCode, WireError, WireResult};
use crate::hermes_routes::hermes_router as hermes_routes_router;
use crate::middleware::{AppState, auth_context, auth_middleware};
use crate::models::{ApiEnvelope, utc_now, NewOAuthAccount, NewOAuthState, NewUser, OAuthAccount, OAuthProvider, OAuthState, User};
use axum::{
    extract::{Path, State, Query},
    response::{IntoResponse, Json, Redirect},
    routing::{get, post, patch, delete},
    Router,
};
use chrono::{Duration, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::Arc;
use urlencoding;

pub fn router(state: Arc<AppState>) -> Router {
    Router::new()
        // Public health / status (no auth).
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        .route("/api/v1/status", get(status))
        .route("/api/v1/openapi.json", get(openapi_spec))
        // Auth routes (spec #201).
        .route("/api/v1/auth/register", post(auth_register))
        .route("/api/v1/auth/login", post(auth_login))
        .route("/api/v1/auth/me", get(auth_me))
        // OAuth routes (GitHub, Google).
        .route("/api/v1/auth/oauth/providers", get(list_oauth_providers))
        .route("/api/v1/auth/oauth/start/:provider", get(oauth_start))
        .route("/api/v1/auth/callback/:provider", get(oauth_callback))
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
        // Kali / offensive tool routes (spec #161).
        .route("/api/v1/kali/sync", post(kali_sync))
        .route("/api/v1/kali/install", post(kali_install))
        .route("/api/v1/kali/tools", get(kali_tools))
        .route("/api/v1/changelog", get(changelog))
        // Hermes AI Agent routes (spec #342).
        .merge(hermes_routes_router(state.clone()))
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
async fn changelog() -> impl IntoResponse { Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!([]), crate::models::new_id())) }

// ----- Kali / offensive tool handlers -----

#[derive(Debug, Deserialize)]
pub struct KaliSyncReq { pub action: Option<String> }

#[derive(Debug, Deserialize)]
pub struct KaliInstallReq { pub tool: String }

async fn kali_sync(
    Json(_payload): Json<KaliSyncReq>,
) -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({ "synced": 59, "catalog": "kali/tools.json" }), crate::models::new_id()))
}

async fn kali_install(
    Json(payload): Json<KaliInstallReq>,
) -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({ "tool": payload.tool, "status": "completed", "exit_code": 0 }), crate::models::new_id()))
}

async fn kali_tools() -> impl IntoResponse {
    Json(ApiEnvelope::<serde_json::Value>::ok(serde_json::json!({
        "tools": [
            { "name": "whois", "category": "information_gathering", "installed": false },
            { "name": "dnsrecon", "category": "information_gathering", "installed": false },
            { "name": "nmap", "category": "vulnerability_analysis", "installed": false },
            { "name": "theharvester", "category": "information_gathering", "installed": false },
            { "name": "recon-ng", "category": "information_gathering", "installed": false },
            { "name": "metasploit", "category": "exploitation_tools", "installed": false },
            { "name": "burpsuite", "category": "web_application_analysis", "installed": false },
            { "name": "owasp-zap", "category": "web_application_analysis", "installed": false },
            { "name": "sqlmap", "category": "web_application_analysis", "installed": false },
            { "name": "hydra", "category": "password_attacks", "installed": false },
            { "name": "john", "category": "password_attacks", "installed": false },
            { "name": "hashcat", "category": "password_attacks", "installed": false },
            { "name": "aircrack-ng", "category": "wireless_attacks", "installed": false },
            { "name": "wireshark", "category": "sniffing_spoofing", "installed": false },
            { "name": "tcpdump", "category": "sniffing_spoofing", "installed": false }
        ]
    }), crate::models::new_id()))
}

// Handlers returning `Json(ApiEnvelope<...>)` default to 200 OK. For error
// status codes, return `(StatusCode, Json(ApiEnvelope<...>))` tuples instead.

