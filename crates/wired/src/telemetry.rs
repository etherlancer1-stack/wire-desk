//! Structured logging and request/trace ID propagation (spec #41, #196).
//! Uses `tracing` with a `RequestId` layer attached via Axum middleware.

use crate::error::WireResult;
use once_cell::sync::Lazy;
use tracing::{info, warn};
use tracing_subscriber::{
    layer::SubscriberExt,
    util::SubscriberInitExt,
    EnvFilter,
};
use tracing_subscriber::fmt::time::ChronoUtc;

static TRACE_ID_FIELD: Lazy<std::sync::atomic::AtomicU64> =
    Lazy::new(|| std::sync::atomic::AtomicU64::new(1));

/// Generate a monotonically increasing trace id (unique within a process).
pub fn next_trace_id() -> String {
    let n = TRACE_ID_FIELD.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("tr-{:016x}", n)
}

/// Initialize the global tracing subscriber based on config.
pub fn init(log_level: &str, log_format: &str) -> WireResult<()> {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new(log_level));

    let fmt_layer = tracing_subscriber::fmt::layer()
        .with_timer(ChronoUtc::rfc_3339())
        .with_target(true);

    let registry = tracing_subscriber::registry().with(filter);

    match log_format {
        "json" => {
            let layer = fmt_layer.json().with_ansi(false);
            registry.with(layer).try_init().ok();
        }
        _ => {
            let layer = fmt_layer.with_ansi(true);
            registry.with(layer).try_init().ok();
        }
    }

    info!("wire-desk telemetry initialized");
    Ok(())
}
