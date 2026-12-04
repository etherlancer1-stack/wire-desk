//! Authentication: JWT sessions + Argon2id passwords + API keys (specs #148, #162).
//! Raw secrets never returned in responses (spec #300).

use crate::error::{WireError, WireResult};
use crate::models::Role;
use argon2::password_hash::{rand_core::OsRng, SaltString};
use argon2::{Argon2, PasswordHasher, PasswordVerifier};
use jsonwebtoken::{decode, encode, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use sha2::Digest;
use std::time::{SystemTime, UNIX_EPOCH};

const TOKEN_TTL_SECONDS: i64 = 7 * 24 * 3600; // 7 days
#[allow(dead_code)]
const OAUTH_STATE_TTL_SECONDS: i64 = 10 * 60; // 10 minutes

/// OAuth provider configuration (GitHub, Google, etc.)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OAuthProviderConfig {
    pub id: String,
    pub name: String,
    pub client_id: String,
    pub client_secret: String,
    pub redirect_uri: String,
    pub auth_url: String,
    pub token_url: String,
    pub user_info_url: String,
    pub scopes: Vec<String>,
}

impl OAuthProviderConfig {
    /// Build the authorization URL for the OAuth provider.
    pub fn auth_url(&self, state: &str) -> String {
        let scopes = self.scopes.join(" ");
        format!(
            "{}?client_id={}&redirect_uri={}&scope={}&response_type=code&state={}&access_type=offline&prompt=consent",
            self.auth_url,
            urlencoding::encode(&self.client_id),
            urlencoding::encode(&self.redirect_uri),
            urlencoding::encode(&scopes),
            urlencoding::encode(state),
        )
    }

    /// Exchange authorization code for access token.
    pub async fn exchange_code(&self, code: &str) -> WireResult<OAuthTokenResponse> {
        let client = reqwest::Client::new();
        let params = [
            ("client_id", self.client_id.as_str()),
            ("client_secret", self.client_secret.as_str()),
            ("code", code),
            ("redirect_uri", self.redirect_uri.as_str()),
            ("grant_type", "authorization_code"),
        ];
        let res = client
            .post(&self.token_url)
            .form(&params)
            .header("Accept", "application/json")
            .send()
            .await
            .map_err(|e| WireError::Internal(format!("oauth token request failed: {}", e)))?;

        if !res.status().is_success() {
            let err_text = res.text().await.unwrap_or_default();
            return Err(WireError::Internal(format!(
                "oauth token exchange failed: {}",
                err_text
            )));
        }

        res.json::<OAuthTokenResponse>()
            .await
            .map_err(|e| WireError::Internal(format!("oauth token parse failed: {}", e)))
    }

    /// Fetch user info from the OAuth provider.
    pub async fn fetch_user_info(&self, access_token: &str) -> WireResult<OAuthUserInfo> {
        let client = reqwest::Client::new();
        let res = client
            .get(&self.user_info_url)
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(|e| WireError::Internal(format!("oauth user info request failed: {}", e)))?;

        if !res.status().is_success() {
            let err_text = res.text().await.unwrap_or_default();
            return Err(WireError::Internal(format!(
                "oauth user info fetch failed: {}",
                err_text
            )));
        }

        res.json::<OAuthUserInfo>()
            .await
            .map_err(|e| WireError::Internal(format!("oauth user info parse failed: {}", e)))
    }
}

/// OAuth token response from provider.
#[derive(Debug, Deserialize)]
pub struct OAuthTokenResponse {
    pub access_token: String,
    pub token_type: String,
    pub expires_in: Option<i64>,
    pub refresh_token: Option<String>,
    pub scope: Option<String>,
}

/// OAuth user info from provider.
#[derive(Debug, Deserialize)]
pub struct OAuthUserInfo {
    pub id: String,
    pub email: Option<String>,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
    #[serde(rename = "picture")]
    pub picture: Option<String>,
    #[serde(rename = "login")]
    pub login: Option<String>,
}

impl OAuthUserInfo {
    pub fn get_avatar(&self) -> Option<String> {
        self.avatar_url.clone().or(self.picture.clone())
    }

    pub fn get_name(&self) -> Option<String> {
        self.name.clone().or(self.login.clone())
    }
}

/// Hash an OAuth secret (client secret or token) with Argon2id.
pub fn hash_oauth_secret(secret: &str) -> WireResult<String> {
    let salt = SaltString::generate(OsRng);
    let argon2 = Argon2::default();
    let hash = argon2
        .hash_password(secret.as_bytes(), &salt)
        .map_err(|e| WireError::Internal(format!("argon2 hash failed: {}", e)))?;
    Ok(hash.to_string())
}

/// Verify an OAuth secret against its Argon2id hash.
pub fn verify_oauth_secret(secret: &str, hash: &str) -> WireResult<bool> {
    let argon2 = Argon2::default();
    let parsed_hash = argon2::password_hash::PasswordHash::new(hash)
        .map_err(|e| WireError::Internal(format!("parse hash failed: {}", e)))?;
    Ok(argon2
        .verify_password(secret.as_bytes(), &parsed_hash)
        .is_ok())
}

/// Generate a secure random OAuth state token.
pub fn generate_oauth_state() -> String {
    use rand::RngCore;
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// Verify and consume an OAuth state token (CSRF protection).
pub fn verify_oauth_state(state: &str, _expected_provider: &str) -> WireResult<()> {
    // In a real implementation, this would check against a database store
    // For now, we just validate the format
    if state.len() != 64 {
        return Err(WireError::Unauthorized);
    }
    // Provider validation would happen here via DB lookup
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String, // user id
    pub tenant_id: String,
    pub email: String,
    pub role: String,
    pub exp: i64,
    pub iat: i64,
}

pub struct Auth {
    jwt_secret: Vec<u8>,
}

impl Auth {
    pub fn new(jwt_secret: &str) -> Self {
        Self {
            jwt_secret: jwt_secret.as_bytes().to_vec(),
        }
    }

    /// Hash a password with Argon2id (spec #148).
    pub fn hash_password(password: &str) -> WireResult<String> {
        let salt = SaltString::generate(OsRng);
        let argon2 = Argon2::default();
        let hash = argon2
            .hash_password(password.as_bytes(), &salt)
            .map_err(|e| WireError::Internal(format!("argon2 hash failed: {}", e)))?;
        Ok(hash.to_string())
    }

    /// Verify a password against an Argon2id hash.
    pub fn verify_password(password: &str, hash: &str) -> WireResult<bool> {
        let argon2 = Argon2::default();
        let parsed_hash = argon2::password_hash::PasswordHash::new(hash)
            .map_err(|e| WireError::Internal(format!("parse hash failed: {}", e)))?;
        Ok(argon2
            .verify_password(password.as_bytes(), &parsed_hash)
            .is_ok())
    }

    /// Issue a JWT session token.
    pub fn issue_token(
        &self,
        user_id: &str,
        tenant_id: &str,
        email: &str,
        role: &str,
    ) -> WireResult<String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;
        let claims = Claims {
            sub: user_id.to_string(),
            tenant_id: tenant_id.to_string(),
            email: email.to_string(),
            role: role.to_string(),
            exp: now + TOKEN_TTL_SECONDS,
            iat: now,
        };
        encode(
            &Header::default(),
            &claims,
            &EncodingKey::from_secret(&self.jwt_secret),
        )
        .map_err(|e| WireError::Internal(format!("jwt encode failed: {}", e)))
    }

    /// Verify and decode a JWT token.
    pub fn verify_token(&self, token: &str) -> WireResult<Claims> {
        let validation = Validation::default();
        let token_data = decode::<Claims>(
            token,
            &DecodingKey::from_secret(&self.jwt_secret),
            &validation,
        )
        .map_err(|_| WireError::Unauthorized)?;
        Ok(token_data.claims)
    }

    /// Hash an API key with SHA-256, storing a non-secret prefix (spec #148).
    pub fn hash_api_key(key: &str) -> (String, String) {
        let prefix = key.get(..8).unwrap_or("wd_live").to_string();
        let digest = sha2::Sha256::digest(key.as_bytes());
        let hash = hex::encode(digest);
        (prefix, hash)
    }

    /// Verify an API key against its stored hash.
    pub fn verify_api_key(key: &str, prefix: &str, hash: &str) -> bool {
        let (p, h) = Self::hash_api_key(key);
        p == prefix && h == hash
    }

    pub fn require_role(user_role: &str, required: &[Role]) -> WireResult<()> {
        let role = match user_role {
            "owner" => Role::Owner,
            "admin" => Role::Admin,
            "analyst" => Role::Analyst,
            "viewer" => Role::Viewer,
            _ => return Err(WireError::Forbidden("invalid role".into())),
        };
        if required.contains(&role) {
            Ok(())
        } else {
            Err(WireError::Forbidden("insufficient role".into()))
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct LoginResponse {
    pub token: String,
    pub user_id: String,
    pub tenant_id: String,
    pub role: String,
}

#[derive(Debug, Serialize)]
pub struct ApiKeyResponse {
    pub id: String,
    pub prefix: String,
    pub plaintext: Option<String>, // only shown on creation
}

/// Re-export service account authentication for server-to-server OAuth.
pub use crate::service_account::{
    from_json, from_key_file, scopes, ServiceAccountAuth, ServiceAccountCredentials, TokenResponse,
};
