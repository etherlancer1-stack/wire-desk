//! Axum HTTP server + graceful shutdown (specs #45, #176, #177, #298, #299).

use crate::config::AppConfig;
use crate::middleware::{
    auth_middleware, cors_middleware, rate_limit_middleware, request_id_middleware,
    security_headers_middleware, AppState,
};
use crate::routes::router;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::signal;
use tower_http::{limit::RequestBodyLimitLayer, trace::TraceLayer};
use tracing::info;

pub async fn run(
    config: Arc<AppConfig>,
    state: Arc<AppState>,
    _db_ready: bool,
) -> std::io::Result<()> {
    let app = router(state.clone())
        .layer(TraceLayer::new_for_http())
        .layer(RequestBodyLimitLayer::new(1024 * 1024)) // spec #197: 1MB body limit
        // Tower wraps outside-in: last added runs first. Order:
        // request_id -> cors -> security_headers -> auth -> rate_limit -> handler.
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            rate_limit_middleware,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            auth_middleware,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            security_headers_middleware,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            cors_middleware,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            request_id_middleware,
        ));

    let addr: SocketAddr = format!("{}:{}", config.host, config.port)
        .parse()
        .expect("invalid bind address");
    info!("listening on http://{}", addr);

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))
}

async fn shutdown_signal() {
    let ctrl_c = async {
        signal::ctrl_c().await.ok();
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut h) = signal::unix::signal(signal::unix::SignalKind::terminate()) {
            h.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    info!("shutdown signal received, draining...");
}
