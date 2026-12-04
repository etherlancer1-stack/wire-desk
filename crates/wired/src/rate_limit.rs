//! Token-bucket rate limiter (specs #149, #193, #283).
//! Per-IP and per-API-key/tenant buckets with headers.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

#[derive(Debug)]
pub struct RateLimiter {
    buckets: Arc<Mutex<HashMap<String, Bucket>>>,
    default_max_rate: f64, // tokens per second
    default_capacity: u64,
}

#[derive(Debug, Clone)]
struct Bucket {
    tokens: f64,
    last: Instant,
    // Per-bucket custom limits (optional)
    custom_max_rate: Option<f64>,
    custom_capacity: Option<u64>,
}

impl RateLimiter {
    pub fn new(default_max_rate: f64, default_capacity: u64) -> Self {
        Self {
            buckets: Arc::new(Mutex::new(HashMap::new())),
            default_max_rate,
            default_capacity,
        }
    }

    /// Returns (allowed, remaining_tokens, retry_after_secs).
    pub fn check(&self, key: &str) -> (bool, u64, u64) {
        self.check_with_limit(key, self.default_capacity, 60)
    }

    /// Check with custom limit and window (in seconds).
    pub fn check_with_limit(&self, key: &str, capacity: u64, window_secs: u64) -> (bool, u64, u64) {
        let now = Instant::now();
        let max_rate = capacity as f64 / window_secs as f64;
        let mut buckets = self.buckets.lock().unwrap();
        let bucket = buckets.entry(key.to_string()).or_insert(Bucket {
            tokens: capacity as f64,
            last: now,
            custom_max_rate: Some(max_rate),
            custom_capacity: Some(capacity),
        });
        // Use custom limits if set, otherwise defaults
        let (max_rate, cap) = match (bucket.custom_max_rate, bucket.custom_capacity) {
            (Some(r), Some(c)) => (r, c),
            _ => (self.default_max_rate, self.default_capacity),
        };
        // Refill tokens based on elapsed time.
        let elapsed = now.duration_since(bucket.last).as_secs_f64();
        bucket.tokens = (bucket.tokens + elapsed * max_rate).min(cap as f64);
        bucket.last = now;
        if bucket.tokens >= 1.0 {
            bucket.tokens -= 1.0;
            (true, bucket.tokens as u64, 0)
        } else {
            let retry_after = ((1.0 - bucket.tokens) / max_rate).ceil() as u64;
            (false, 0, retry_after.max(1))
        }
    }

    pub fn prune(&self) {
        // Optional: prune stale buckets to bound memory (spec #240).
        let mut buckets = self.buckets.lock().unwrap();
        let capacity = self.default_capacity;
        buckets.retain(|_, b| b.tokens < capacity as f64 || b.last.elapsed().as_secs() < 3600);
    }
}

pub struct RateLimitHeaders {
    pub limit: u64,
    pub remaining: u64,
    pub retry_after: Option<u64>,
}

impl RateLimitHeaders {
    pub fn from_check(allowed: bool, remaining: u64, retry_after: u64, capacity: u64) -> Self {
        Self {
            limit: capacity,
            remaining,
            retry_after: if allowed { None } else { Some(retry_after) },
        }
    }
}
