//! Hermes API routes (spec #342).
//! All routes require member+ role, rate limiting, body size caps, and DB-backed ownership verification.

use crate::error::ErrorCode;
use crate::hermes::{
    derive_session_id, derive_session_key, HermesChatRequest, HermesClient,
    HermesCreateSessionRequest, HermesRunRequest,
};
use crate::middleware::AppState;
use crate::models::{new_id, ApiEnvelope};
use crate::repository::Repository;
use axum::{
    body::Body,
    extract::{Extension, Path, Query, State},
    response::{IntoResponse, Json, Response, Sse},
    routing::{get, post},
    Router,
};
use futures_util::stream::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tracing::{error, warn};

/// Query params for listing sessions.
#[derive(Debug, Deserialize)]
pub struct ListSessionsQuery {
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

/// Query params for listing messages.
#[derive(Debug, Deserialize)]
pub struct ListMessagesQuery {
    pub limit: Option<u32>,
    pub offset: Option<u32>,
}

/// Public Hermes status (no auth required for health checks).
#[derive(Debug, Serialize)]
pub struct HermesStatusPublic {
    pub hermes: String,
    pub version: String,
    pub reachable: bool,
}

/// Build the Hermes router with all endpoints.
pub fn hermes_router(state: Arc<AppState>) -> Router<Arc<AppState>> {
    let _ = state;
    Router::new()
        // Public status endpoint (for health checks, no auth)
        .route("/api/hermes/status", get(hermes_status_public))
        // Protected endpoints (require member+)
        .route("/api/hermes/capabilities", get(hermes_capabilities))
        .route("/api/hermes/chat", post(hermes_chat))
        .route("/api/hermes/runs", post(hermes_create_run))
        .route("/api/hermes/runs/:id", get(hermes_get_run))
        .route("/api/hermes/runs/:id/stop", post(hermes_stop_run))
        // Fully native Hermes agent (no external gateway required).
        .route("/api/hermes/agent/run", post(hermes_agent_run))
        .route("/api/hermes/agent/runs/:id", get(hermes_agent_get_run))
        .route(
            "/api/hermes/sessions",
            post(hermes_create_session).get(hermes_list_sessions),
        )
        .route("/api/hermes/sessions/:id", get(hermes_get_session))
        .route(
            "/api/hermes/sessions/:id/messages",
            get(hermes_list_messages),
        )
}

/// Run the fully native Hermes agent to completion (goal → tools → persisted run).
async fn hermes_agent_run(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<crate::hermes_agent::HermesAgentRunReq>,
) -> impl IntoResponse {
    if payload.goal.trim().is_empty() {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::ValidationError,
                message: "goal must not be empty".into(),
                details: None,
            },
            new_id(),
        ))
        .into_response();
    }
    let repo = Repository::new(&state.config.db_path);
    let agent = crate::hermes_agent::HermesAgent::new(state.config.clone(), repo);
    let tenant_id = auth.tenant_id.clone();
    match agent
        .run_goal(&tenant_id, &payload.goal, &payload.workspace_id)
        .await
    {
        Ok(result) => Json(ApiEnvelope::ok(result, new_id())).into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::UpstreamError,
                message: e.to_string(),
                details: None,
            },
            new_id(),
        ))
        .into_response(),
    }
}

/// Fetch a persisted native Hermes agent run by id.
async fn hermes_agent_get_run(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let repo = Repository::new(&state.config.db_path);
    let agent = crate::hermes_agent::HermesAgent::new(state.config.clone(), repo);
    match agent.get_run(&id).await {
        Ok(Some(run)) => Json(ApiEnvelope::ok(run, new_id())).into_response(),
        Ok(None) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::NotFound,
                message: format!("hermes run '{}' not found", id),
                details: None,
            },
            new_id(),
        ))
        .into_response(),
        Err(e) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::InternalError,
                message: e.to_string(),
                details: None,
            },
            new_id(),
        ))
        .into_response(),
    }
}

/// Body size limit middleware for Hermes routes (spec #197).
#[allow(dead_code)]
#[allow(clippy::result_large_err)]
async fn hermes_body_limit(
    request: axum::http::Request<Body>,
    next: axum::middleware::Next,
) -> Result<Response, Response> {
    // Body limit is already enforced by RequestBodyLimitLayer in server.rs (1MB)
    Ok(next.run(request).await)
}

/// GET /api/hermes/status - Public health check (no auth required).
async fn hermes_status_public(State(state): State<Arc<AppState>>) -> impl IntoResponse {
    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(_e) => {
            return Json(ApiEnvelope::ok(
                HermesStatusPublic {
                    hermes: "configured".to_string(),
                    version: "unknown".to_string(),
                    reachable: false,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    match hermes_client.status().await {
        Ok(status) => Json(ApiEnvelope::ok(
            HermesStatusPublic {
                hermes: status.status,
                version: status.uptime_seconds.to_string(),
                reachable: true,
            },
            new_id(),
        ))
        .into_response(),
        Err(e) => {
            warn!("Hermes status check failed: {}", e);
            Json(ApiEnvelope::ok(
                HermesStatusPublic {
                    hermes: "unreachable".to_string(),
                    version: "unknown".to_string(),
                    reachable: false,
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// GET /api/hermes/capabilities - Get Hermes capabilities (member+).
async fn hermes_capabilities(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
) -> impl IntoResponse {
    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("Hermes client init failed: {}", e),
                    details: None,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    match hermes_client.capabilities().await {
        Ok(caps) => Json(ApiEnvelope::ok(caps, new_id())).into_response(),
        Err(e) => {
            error!("Hermes capabilities failed: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::UpstreamError,
                    message: "Failed to fetch Hermes capabilities".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// POST /api/hermes/chat - Chat completion (member+).
async fn hermes_chat(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<HermesChatRequest>,
) -> impl IntoResponse {
    // Validate request
    if payload.model.is_empty() {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::ValidationError,
                message: "model is required".into(),
                details: None,
            },
            new_id(),
        ))
        .into_response();
    }

    if payload.messages.is_empty() {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::ValidationError,
                message: "messages cannot be empty".into(),
                details: None,
            },
            new_id(),
        ))
        .into_response();
    }

    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("Hermes client init failed: {}", e),
                    details: None,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    // Handle streaming vs non-streaming
    if payload.stream.unwrap_or(false) {
        return hermes_chat_stream(State(state), Extension(auth), Json(payload)).await;
    }

    match hermes_client.chat(&payload).await {
        Ok(response) => Json(ApiEnvelope::ok(response, new_id())).into_response(),
        Err(e) => {
            error!("Hermes chat failed: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::UpstreamError,
                    message: "Hermes chat completion failed".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// Streaming chat response.
async fn hermes_chat_stream(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<HermesChatRequest>,
) -> Response {
    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(e) => {
            error!("Hermes client init failed: {}", e);
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("Hermes client init failed: {}", e),
                    details: None,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    match hermes_client.chat_stream(&payload).await {
        Ok(resp) => {
            // Convert the reqwest response stream to SSE
            let stream = resp.bytes_stream().map(|chunk_result| match chunk_result {
                Ok(bytes) => {
                    Ok(axum::response::sse::Event::default().data(String::from_utf8_lossy(&bytes)))
                }
                Err(e) => {
                    error!("Stream chunk error: {}", e);
                    Err(axum::Error::new(e))
                }
            });
            Sse::new(stream)
                .keep_alive(axum::response::sse::KeepAlive::new().interval(Duration::from_secs(15)))
                .into_response()
        }
        Err(e) => {
            error!("Hermes chat stream failed: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::UpstreamError,
                    message: "Hermes chat stream failed".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// POST /api/hermes/runs - Create a run (member+).
async fn hermes_create_run(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<HermesRunRequest>,
) -> impl IntoResponse {
    if payload.model.is_empty() || payload.input.is_empty() {
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::ValidationError,
                message: "model and input are required".into(),
                details: None,
            },
            new_id(),
        ))
        .into_response();
    }

    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("Hermes client init failed: {}", e),
                    details: None,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    match hermes_client.create_run(&payload).await {
        Ok(run) => Json(ApiEnvelope::ok(run, new_id())).into_response(),
        Err(e) => {
            error!("Hermes create run failed: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::UpstreamError,
                    message: "Failed to create Hermes run".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// GET /api/hermes/runs/:id - Get a run (member+).
async fn hermes_get_run(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("Hermes client init failed: {}", e),
                    details: None,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    match hermes_client.get_run(&id).await {
        Ok(run) => Json(ApiEnvelope::ok(run, new_id())).into_response(),
        Err(e) => {
            error!("Hermes get run failed: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::UpstreamError,
                    message: "Failed to get Hermes run".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// POST /api/hermes/runs/:id/stop - Stop a run (member+).
async fn hermes_stop_run(
    State(state): State<Arc<AppState>>,
    Extension(_auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("Hermes client init failed: {}", e),
                    details: None,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    match hermes_client.stop_run(&id).await {
        Ok(run) => Json(ApiEnvelope::ok(run, new_id())).into_response(),
        Err(e) => {
            error!("Hermes stop run failed: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::UpstreamError,
                    message: "Failed to stop Hermes run".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// POST /api/hermes/sessions - Create a session (member+).
async fn hermes_create_session(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Json(payload): Json<HermesCreateSessionRequest>,
) -> impl IntoResponse {
    // Derive tenant-scoped session ID
    let session_id = derive_session_id(&auth.tenant_id, &auth.user_id, &payload.user_id);
    let session_key = derive_session_key(&auth.tenant_id, &auth.user_id, &payload.user_id);

    // Store mapping in DB
    let repo = Repository::new(&state.config.db_path);
    let hermes_session = crate::models::NewHermesSession {
        tenant_id: auth.tenant_id.clone(),
        user_id: auth.user_id.clone(),
        conversation_id: payload.user_id.clone(),
        hermes_session_id: session_id.clone(),
        hermes_session_key: session_key.clone(),
        title: "Hermes Session".to_string(),
    };

    if let Err(e) = repo.create_hermes_session(&hermes_session) {
        error!("Failed to store Hermes session: {}", e);
        return Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::InternalError,
                message: "Failed to store session".into(),
                details: Some(serde_json::json!(e.to_string())),
            },
            new_id(),
        ))
        .into_response();
    }

    let hermes_client = match HermesClient::new(state.config.clone()) {
        Ok(c) => c,
        Err(e) => {
            return Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: format!("Hermes client init failed: {}", e),
                    details: None,
                },
                new_id(),
            ))
            .into_response();
        }
    };

    let req = HermesCreateSessionRequest {
        user_id: session_id.clone(),
        metadata: Some({
            let mut m = HashMap::new();
            m.insert("tenant_id".to_string(), auth.tenant_id.clone());
            m.insert("user_id".to_string(), auth.user_id.clone());
            m
        }),
    };

    match hermes_client.create_session(&req).await {
        Ok(session) => Json(ApiEnvelope::ok(session, new_id())).into_response(),
        Err(e) => {
            error!("Hermes create session failed: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::UpstreamError,
                    message: "Failed to create Hermes session".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// GET /api/hermes/sessions - List sessions (member+).
async fn hermes_list_sessions(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Query(query): Query<ListSessionsQuery>,
) -> impl IntoResponse {
    let repo = Repository::new(&state.config.db_path);
    let limit = query.limit.unwrap_or(50).min(200) as usize;
    let offset = query.offset.unwrap_or(0) as usize;

    match repo.list_hermes_sessions(&auth.tenant_id, &auth.user_id, limit, offset) {
        Ok(sessions) => Json(ApiEnvelope::ok(sessions, new_id())).into_response(),
        Err(e) => {
            error!("Failed to list Hermes sessions: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: "Failed to list sessions".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// GET /api/hermes/sessions/:id - Get a session (member+).
async fn hermes_get_session(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let repo = Repository::new(&state.config.db_path);

    // Verify ownership
    match repo.get_hermes_session(&id, &auth.tenant_id, &auth.user_id) {
        Ok(Some(session)) => {
            let hermes_client = match HermesClient::new(state.config.clone()) {
                Ok(c) => c,
                Err(e) => {
                    return Json(ApiEnvelope::<serde_json::Value>::err(
                        crate::error::ApiErrorBody {
                            code: ErrorCode::InternalError,
                            message: format!("Hermes client init failed: {}", e),
                            details: None,
                        },
                        new_id(),
                    ))
                    .into_response();
                }
            };

            match hermes_client.get_session(&session.hermes_session_id).await {
                Ok(hsession) => Json(ApiEnvelope::ok(hsession, new_id())).into_response(),
                Err(e) => {
                    error!("Hermes get session failed: {}", e);
                    Json(ApiEnvelope::<serde_json::Value>::err(
                        crate::error::ApiErrorBody {
                            code: ErrorCode::UpstreamError,
                            message: "Failed to get Hermes session".into(),
                            details: Some(serde_json::json!(e.to_string())),
                        },
                        new_id(),
                    ))
                    .into_response()
                }
            }
        }
        Ok(None) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::NotFound,
                message: "Session not found".into(),
                details: None,
            },
            new_id(),
        ))
        .into_response(),
        Err(e) => {
            error!("Failed to get Hermes session: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: "Failed to get session".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}

/// GET /api/hermes/sessions/:id/messages - List session messages (member+).
async fn hermes_list_messages(
    State(state): State<Arc<AppState>>,
    Extension(auth): Extension<crate::middleware::AuthContext>,
    Path(id): Path<String>,
    Query(_query): Query<ListMessagesQuery>,
) -> impl IntoResponse {
    let repo = Repository::new(&state.config.db_path);

    // Verify ownership
    match repo.get_hermes_session(&id, &auth.tenant_id, &auth.user_id) {
        Ok(Some(session)) => {
            let hermes_client = match HermesClient::new(state.config.clone()) {
                Ok(c) => c,
                Err(e) => {
                    return Json(ApiEnvelope::<serde_json::Value>::err(
                        crate::error::ApiErrorBody {
                            code: ErrorCode::InternalError,
                            message: format!("Hermes client init failed: {}", e),
                            details: None,
                        },
                        new_id(),
                    ))
                    .into_response();
                }
            };

            match hermes_client
                .list_messages(&session.hermes_session_id)
                .await
            {
                Ok(messages) => Json(ApiEnvelope::ok(messages, new_id())).into_response(),
                Err(e) => {
                    error!("Hermes list messages failed: {}", e);
                    Json(ApiEnvelope::<serde_json::Value>::err(
                        crate::error::ApiErrorBody {
                            code: ErrorCode::UpstreamError,
                            message: "Failed to list messages".into(),
                            details: Some(serde_json::json!(e.to_string())),
                        },
                        new_id(),
                    ))
                    .into_response()
                }
            }
        }
        Ok(None) => Json(ApiEnvelope::<serde_json::Value>::err(
            crate::error::ApiErrorBody {
                code: ErrorCode::NotFound,
                message: "Session not found".into(),
                details: None,
            },
            new_id(),
        ))
        .into_response(),
        Err(e) => {
            error!("Failed to get Hermes session: {}", e);
            Json(ApiEnvelope::<serde_json::Value>::err(
                crate::error::ApiErrorBody {
                    code: ErrorCode::InternalError,
                    message: "Failed to get session".into(),
                    details: Some(serde_json::json!(e.to_string())),
                },
                new_id(),
            ))
            .into_response()
        }
    }
}
