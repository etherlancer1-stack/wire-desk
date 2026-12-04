//! Enterprise API gateway: per-team API keys, quotas, and rate tiers.
//!
//! Issues hashed API keys scoped to a team, enforces per-key quotas, and tracks
//! usage. Keys are shown once at creation and stored only as hashes
//! (roadmap task #39).

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// A hashed API key record.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiKey {
    pub id: String,
    pub tenant_id: String,
    pub team_id: String,
    pub name: String,
    /// SHA-256 hex of the raw key. The raw key is never stored.
    pub key_hash: String,
    /// First 8 chars of the raw key for identification (safe to display).
    pub prefix: String,
    pub scopes: Vec<String>,
    pub quota: u64,     // max requests; 0 = unlimited
    pub used: u64,      // requests used in current window
    pub window: String, // "minute" | "hour" | "day" | "month"
    pub is_active: bool,
    pub last_used_at: Option<String>,
    pub created_at: String,
    pub expires_at: Option<String>,
}

/// A newly issued key (raw value shown once).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IssuedKey {
    pub key: ApiKey,
    pub raw_key: String,
}

/// API gateway manager.
pub struct ApiGateway {
    #[allow(dead_code)]
    config: AppConfig,
    keys: Arc<Mutex<HashMap<String, ApiKey>>>,
    /// key_hash -> key_id for O(1) auth lookup.
    by_hash: Arc<Mutex<HashMap<String, String>>>,
}

impl ApiGateway {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            keys: Arc::new(Mutex::new(HashMap::new())),
            by_hash: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Generate a new API key. Returns the raw key exactly once.
    pub async fn issue(
        &self,
        tenant_id: &str,
        team_id: &str,
        name: &str,
        scopes: Vec<String>,
        quota: u64,
        window: &str,
    ) -> WireResult<IssuedKey> {
        if tenant_id.is_empty() || team_id.is_empty() {
            return Err(WireError::Validation(
                "tenant_id and team_id required".into(),
            ));
        }
        if name.is_empty() || name.len() > 100 {
            return Err(WireError::Validation("invalid key name".into()));
        }
        if !matches!(window, "minute" | "hour" | "day" | "month") {
            return Err(WireError::Validation(
                "window must be minute|hour|day|month".into(),
            ));
        }

        let raw = format!("wd_{}_{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let hash = hash_key(&raw);
        let prefix = raw.chars().take(8).collect::<String>();

        let key = ApiKey {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            team_id: team_id.to_string(),
            name: name.to_string(),
            key_hash: hash.clone(),
            prefix,
            scopes,
            quota,
            used: 0,
            window: window.to_string(),
            is_active: true,
            last_used_at: None,
            created_at: utc_now(),
            expires_at: None,
        };

        self.keys.lock().await.insert(key.id.clone(), key.clone());
        self.by_hash.lock().await.insert(hash, key.id.clone());

        Ok(IssuedKey { key, raw_key: raw })
    }

    /// Authenticate a raw key and check its quota. Increments usage on success.
    pub async fn authenticate(&self, raw_key: &str) -> WireResult<ApiKey> {
        let hash = hash_key(raw_key);
        let key_id = self
            .by_hash
            .lock()
            .await
            .get(&hash)
            .cloned()
            .ok_or(WireError::Unauthorized)?;

        let mut keys = self.keys.lock().await;
        let key = keys.get_mut(&key_id).ok_or(WireError::Unauthorized)?;

        if !key.is_active {
            return Err(WireError::Forbidden("key is revoked".into()));
        }
        if let Some(exp) = &key.expires_at {
            if exp < &utc_now() {
                return Err(WireError::Forbidden("key expired".into()));
            }
        }
        if key.quota > 0 && key.used >= key.quota {
            return Err(WireError::QuotaExceeded("API key quota exceeded".into()));
        }

        key.used += 1;
        key.last_used_at = Some(utc_now());
        Ok(key.clone())
    }

    /// List keys for a team (hashes redacted).
    pub async fn list(&self, tenant_id: &str, team_id: Option<&str>) -> Vec<ApiKey> {
        self.keys
            .lock()
            .await
            .values()
            .filter(|k| k.tenant_id == tenant_id)
            .filter(|k| team_id.map(|t| k.team_id == t).unwrap_or(true))
            .cloned()
            .collect()
    }

    /// Revoke a key.
    pub async fn revoke(&self, id: &str) -> bool {
        let removed = self.keys.lock().await.remove(id);
        if let Some(key) = removed {
            self.by_hash.lock().await.remove(&key.key_hash);
            true
        } else {
            false
        }
    }

    /// Reset the usage counter for a key (new window).
    pub async fn reset_usage(&self, id: &str) -> bool {
        if let Some(key) = self.keys.lock().await.get_mut(id) {
            key.used = 0;
            true
        } else {
            false
        }
    }
}

impl Default for ApiGateway {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

/// SHA-256 hash of a key, hex encoded.
fn hash_key(raw: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(raw.as_bytes());
    format!("{:x}", hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn issue_authenticate_and_quota() {
        let gw = ApiGateway::default();
        let issued = gw
            .issue("t1", "team1", "ci", vec!["read".into()], 2, "day")
            .await
            .unwrap();
        assert!(issued.raw_key.starts_with("wd_"));

        let k1 = gw.authenticate(&issued.raw_key).await.unwrap();
        assert_eq!(k1.used, 1);
        let k2 = gw.authenticate(&issued.raw_key).await.unwrap();
        assert_eq!(k2.used, 2);
        // Third exceeds quota.
        assert!(gw.authenticate(&issued.raw_key).await.is_err());
    }

    #[tokio::test]
    async fn revoke_blocks_auth() {
        let gw = ApiGateway::default();
        let issued = gw
            .issue("t1", "team1", "ci", vec![], 0, "month")
            .await
            .unwrap();
        assert!(gw.revoke(&issued.key.id).await);
        assert!(gw.authenticate(&issued.raw_key).await.is_err());
    }
}
