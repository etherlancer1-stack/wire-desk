//! Axum middleware: request ID, CORS, security headers, rate limiting, auth (specs #149-151, #156, #193-199).

use crate::auth::Auth;
use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::ApiEnvelope;
use crate::rate_limit::{RateLimiter, RateLimitHeaders};
use crate::security::redact_secrets;
use axum::{
    extract::State,
    http::{HeaderMap, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    body::Body,
};
use r2d2::Pool;
use r2d2_sqlite::SqliteConnectionManager;
use std::sync::Arc;
use tracing::{debug, warn};

pub struct AppState {
    pub auth: Arc<Auth>,
    pub rate_limiter: Arc<RateLimiter>,
    pub allowed_origins: Vec<String>,
    pub db_pool: Pool<SqliteConnectionManager>,
    pub config: Arc<AppConfig>,
    /// OAuth client secrets cached at startup (provider_id -> client_secret).
    /// Never read from env at request time.
    pub oauth_client_secrets: std::sync::Arc<std::collections::HashMap<String, String>>,
    /// Repo catalog & clone harness (250+ embedded repositories).
    pub repo_harness: Arc<crate::repo_harness::RepoHarness>,
}

/// Request ID + logging middleware (specs #41, #196).
pub async fn request_id_middleware(
    State(_state): State<Arc<AppState>>,
    mut request: Request<Body>,
    next: Next,
) -> Result<Response, Response> {
    let request_id = request.headers()
        .get("X-Request-Id")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .unwrap_or_else(|| crate::models::new_id());
    request.extensions_mut().insert(request_id.clone());
    let response = next.run(request).await;
    Ok(response)
}

/// Security headers middleware (specs #150, #299).
pub async fn security_headers_middleware(
    State(state): State<Arc<AppState>>,
    request: Request<Body>,
    next: Next,
) -> Result<Response, Response> {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert("X-Content-Type-Options", "nosniff".parse().unwrap());
    headers.insert("X-Frame-Options", "DENY".parse().unwrap());
    headers.insert("Cache-Control", "no-store".parse().unwrap());
    headers.insert("Referrer-Policy", "strict-origin-when-cross-origin".parse().unwrap());
    headers.insert("Cross-Origin-Opener-Policy", "same-origin".parse().unwrap());
    headers.insert("Cross-Origin-Resource-Policy", "same-origin".parse().unwrap());
    headers.insert("Permissions-Policy", "geolocation=(), microphone=(), camera=()".parse().unwrap());
    
    // HSTS only in production with HTTPS
    if state.config.is_production() {
        headers.insert("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload".parse().unwrap());
    }
    
    // CSP with nonce support (nonce would be generated per-request in a real implementation)
    let csp = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self' https: wss:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
    headers.insert("Content-Security-Policy", csp.parse().unwrap());
    
    Ok(response)
}

/// CORS middleware (specs #198, #150).
/// In production: deny-by-default, explicit allowlist only.
/// In development: allow localhost origins for convenience.
pub async fn cors_middleware(
    State(state): State<Arc<AppState>>,
    request: Request<Body>,
    next: Next,
) -> Result<Response, Response> {
    let origin = request.headers().get("origin").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    
    let allowed = if state.config.is_production() {
        // Production: deny-by-default, exact match only
        state.allowed_origins.iter().any(|o| o == &origin)
    } else {
        // Development: allow empty/loopback origins
        state.allowed_origins.is_empty() 
            || state.allowed_origins.iter().any(|o| o == "*" || o == &origin)
            || origin.starts_with("http://localhost") 
            || origin.starts_with("http://127.0.0.1")
    };
    
    let mut response = next.run(request).await;
    if allowed && !origin.is_empty() {
        response.headers_mut().insert("Access-Control-Allow-Origin", origin.parse().unwrap());
        response.headers_mut().insert("Access-Control-Allow-Credentials", "true".parse().unwrap());
        response.headers_mut().insert("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS".parse().unwrap());
        response.headers_mut().insert("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-Id".parse().unwrap());
        response.headers_mut().insert("Access-Control-Max-Age", "86400".parse().unwrap());
    }
    Ok(response)
}

/// Auth middleware: validates Bearer JWT or API key (specs #162, #300).
pub async fn auth_middleware(
    State(state): State<Arc<AppState>>,
    mut request: Request<Body>,
    next: Next,
) -> Result<Response, Response> {
    let auth_header = request.headers().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    if let Some(token) = auth_header.strip_prefix("Bearer ") {
        // API key: wd_live_...
        if token.starts_with("wd_live_") {
            // API key lookup happens in route handlers via repo; here just mark as authenticated.
            request.extensions_mut().insert(AuthContext { kind: AuthKind::ApiKey, user_id: "api_key".into(), tenant_id: "".into(), role: "analyst".into() });
            return Ok(next.run(request).await);
        }
        // JWT session.
        match state.auth.verify_token(&token) {
            Ok(claims) => {
                request.extensions_mut().insert(AuthContext { kind: AuthKind::Session, user_id: claims.sub, tenant_id: claims.tenant_id, role: claims.role });
                Ok(next.run(request).await)
            }
            Err(_) => {
                let response = StatusCode::UNAUTHORIZED.into_response();
                Ok(response)
            }
        }
    } else {
        let response = StatusCode::UNAUTHORIZED.into_response();
        Ok(response)
    }
}

#[derive(Debug, Clone)]
enum AuthKind { Session, ApiKey }

#[derive(Debug, Clone)]
pub struct AuthContext {
    pub kind: AuthKind,
    pub user_id: String,
    pub tenant_id: String,
    pub role: String,
}

/// Extract auth context from request extensions.
pub fn auth_context(request: &Request<Body>) -> WireResult<AuthContext> {
    request.extensions().get::<AuthContext>()
        .cloned()
        .ok_or(WireError::Unauthorized)
}

/// Rate limit middleware (specs #149, #193).
/// Keys on IP + user ID (or role bucket) for proper separation.
pub async fn rate_limit_middleware(
    State(state): State<Arc<AppState>>,
    request: Request<Body>,
    next: Next,
) -> Result<Response, Response> {
    // Extract client IP (consider X-Forwarded-For for proxied setups)
    let ip = request.headers()
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_string())
        .or_else(|| {
            request.headers()
                .get("x-real-ip")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_string())
        })
        .unwrap_or_else(|| "unknown".to_string());

    // Extract auth context for user/role-based bucketing
    let auth_ctx = request.extensions().get::<AuthContext>();
    let (user_bucket, role) = match auth_ctx {
        Some(ctx) => (ctx.user_id.clone(), ctx.role.clone()),
        None => ("anonymous".to_string(), "anonymous".to_string()),
    };

    // Composite key: ip:role:user (or ip:anonymous)
    let key = if user_bucket == "anonymous" || user_bucket.is_empty() {
        format!("ip:{}:anon", ip)
    } else {
        format!("ip:{}:user:{}", ip, user_bucket)
    };

    // Different limits per role
    let (limit, window_secs) = match role.as_str() {
        "admin" | "owner" => (200, 60),      // Higher limits for admins
        "analyst" | "member" => (100, 60),   // Standard limits
        "api_key" => (500, 60),              // API keys get higher limits
        _ => (20, 60),                       // Anonymous: strict
    };

    let (allowed, remaining, retry_after) = state.rate_limiter.check_with_limit(&key, limit, window_secs);
    let headers = RateLimitHeaders::from_check(allowed, remaining, limit, limit);
    if !allowed {
        warn!("rate limited for key: {}", redact_secrets(&key));
        let mut res = axum::response::Response::builder()
            .status(StatusCode::TOO_MANY_REQUESTS)
            .header("Retry-After", retry_after.unwrap_or(window_secs as u64).to_string())
            .header("X-RateLimit-Limit", limit.to_string())
            .header("X-RateLimit-Remaining", "0")
            .header("X-RateLimit-Reset", (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + window_secs as u64).to_string())
            .body(Body::empty())
            .unwrap();
        return Ok(res);
    }
    let mut response = next.run(request).await;
    let h = response.headers_mut();
    let _ = h.insert("X-RateLimit-Limit", limit.to_string().parse().unwrap());
    let _ = h.insert("X-RateLimit-Remaining", remaining.to_string().parse().unwrap());
    let _ = h.insert("X-RateLimit-Reset", (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + window_secs as u64).to_string().parse().unwrap());
    Ok(response)
}

impl RateLimiter {
    pub fn capacity(&self) -> u64 { 100 }
}
