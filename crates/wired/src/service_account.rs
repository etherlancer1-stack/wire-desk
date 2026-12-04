//! Google OAuth 2.0 Service Account Authentication (Server-to-Server / 2-Legged OAuth)
//! Supports JWT assertion flow for Google Cloud APIs and domain-wide delegation.

use crate::error::{WireError, WireResult};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use pkcs8::DecodePrivateKey;
use reqwest::Client;
use rsa::{pkcs1v15::SigningKey, sha2::Sha256, PrivateKey};
use serde::{Deserialize, Serialize};
use signature::{SignatureEncoding, Signer};
use std::time::{SystemTime, UNIX_EPOCH};

/// Google OAuth 2.0 token endpoint.
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";

/// Maximum token lifetime (1 hour per Google spec).
const MAX_TOKEN_LIFETIME_SECS: i64 = 3600;

/// Service account credentials loaded from JSON key file.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ServiceAccountCredentials {
    pub r#type: String,
    pub project_id: String,
    pub private_key_id: String,
    pub private_key: String,
    pub client_email: String,
    pub client_id: String,
    pub auth_uri: String,
    pub token_uri: String,
    pub auth_provider_x509_cert_url: String,
    pub client_x509_cert_url: String,
    pub universe_domain: Option<String>,
}

impl ServiceAccountCredentials {
    /// Load credentials from a JSON key file.
    pub fn from_file(path: &str) -> WireResult<Self> {
        let content = std::fs::read_to_string(path).map_err(|e| {
            WireError::Internal(format!("failed to read service account key: {}", e))
        })?;
        serde_json::from_str(&content)
            .map_err(|e| WireError::Internal(format!("failed to parse service account key: {}", e)))
    }

    /// Load credentials from a JSON string.
    pub fn from_json(json: &str) -> WireResult<Self> {
        serde_json::from_str(json)
            .map_err(|e| WireError::Internal(format!("failed to parse service account key: {}", e)))
    }

    /// Validate credentials are for a service account.
    pub fn validate(&self) -> WireResult<()> {
        if self.r#type != "service_account" {
            return Err(WireError::Validation("not a service account key".into()));
        }
        if self.private_key.is_empty() {
            return Err(WireError::Validation("private key is empty".into()));
        }
        if self.client_email.is_empty() {
            return Err(WireError::Validation("client email is empty".into()));
        }
        Ok(())
    }
}

/// JWT header for service account assertions.
#[derive(Debug, Serialize)]
struct JwtHeader {
    alg: String,
    typ: String,
    kid: String,
}

/// JWT claim set for service account assertions.
#[derive(Debug, Serialize)]
struct JwtClaimSet {
    iss: String,   // service account email
    scope: String, // space-delimited scopes
    aud: String,   // token endpoint
    exp: i64,      // expiration time
    iat: i64,      // issued at
    #[serde(skip_serializing_if = "Option::is_none")]
    sub: Option<String>, // user to impersonate (domain-wide delegation)
}

/// OAuth 2.0 token response from Google.
#[derive(Debug, Deserialize)]
pub struct TokenResponse {
    pub access_token: String,
    pub token_type: String,
    pub expires_in: i64,
    #[serde(default)]
    pub scope: Option<String>,
}

/// Service account authenticator for server-to-server OAuth.
pub struct ServiceAccountAuth {
    credentials: ServiceAccountCredentials,
    signing_key: SigningKey<Sha256>,
    http_client: Client,
}

impl ServiceAccountAuth {
    /// Create a new service account authenticator from credentials.
    pub fn new(credentials: ServiceAccountCredentials) -> WireResult<Self> {
        credentials.validate()?;

        // Parse PKCS#8 private key
        let private_key_pem = Self::ensure_pem_format(&credentials.private_key);
        let private_key = PrivateKey::from_pkcs8_pem(&private_key_pem)
            .map_err(|e| WireError::Internal(format!("failed to parse private key: {}", e)))?;

        // Create signing key for RS256
        let signing_key = SigningKey::<Sha256>::new(private_key);

        Ok(Self {
            credentials,
            signing_key,
            http_client: Client::new(),
        })
    }

    /// Ensure private key is in proper PEM format.
    fn ensure_pem_format(key: &str) -> String {
        if key.contains("-----BEGIN") {
            key.to_string()
        } else {
            format!(
                "-----BEGIN PRIVATE KEY-----\n{}\n-----END PRIVATE KEY-----",
                key
            )
        }
    }

    /// Create a JWT assertion for the given scopes and optional subject (impersonation).
    fn create_jwt_assertion(&self, scopes: &[String], subject: Option<&str>) -> WireResult<String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs() as i64;

        let header = JwtHeader {
            alg: "RS256".to_string(),
            typ: "JWT".to_string(),
            kid: self.credentials.private_key_id.clone(),
        };

        let claim_set = JwtClaimSet {
            iss: self.credentials.client_email.clone(),
            scope: scopes.join(" "),
            aud: GOOGLE_TOKEN_URL.to_string(),
            exp: now + MAX_TOKEN_LIFETIME_SECS,
            iat: now,
            sub: subject.map(|s| s.to_string()),
        };

        // Encode header and claims to base64url
        let header_b64 = Self::base64url_encode(
            &serde_json::to_vec(&header)
                .map_err(|e| WireError::Internal(format!("header serialize failed: {}", e)))?,
        );
        let claims_b64 = Self::base64url_encode(
            &serde_json::to_vec(&claim_set)
                .map_err(|e| WireError::Internal(format!("claims serialize failed: {}", e)))?,
        );

        let signing_input = format!("{}.{}", header_b64, claims_b64);

        // Sign with RSA-PKCS1v15-SHA256
        let signature = self
            .signing_key
            .try_sign(signing_input.as_bytes())
            .map_err(|e| WireError::Internal(format!("signing failed: {}", e)))?;
        let signature_b64 = Self::base64url_encode(&signature.to_vec());

        Ok(format!("{}.{}", signing_input, signature_b64))
    }

    /// Base64url encode (no padding).
    fn base64url_encode(input: &[u8]) -> String {
        URL_SAFE_NO_PAD.encode(input)
    }

    /// Request an access token using the JWT assertion flow.
    pub async fn get_access_token(&self, scopes: &[String]) -> WireResult<TokenResponse> {
        let assertion = self.create_jwt_assertion(scopes, None)?;
        self.request_token(&assertion).await
    }

    /// Request an access token with domain-wide delegation (impersonation).
    pub async fn get_delegated_token(
        &self,
        scopes: &[String],
        user_email: &str,
    ) -> WireResult<TokenResponse> {
        let assertion = self.create_jwt_assertion(scopes, Some(user_email))?;
        self.request_token(&assertion).await
    }

    /// Internal: POST the JWT assertion to Google's token endpoint.
    async fn request_token(&self, assertion: &str) -> WireResult<TokenResponse> {
        let params = [
            ("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer"),
            ("assertion", assertion),
        ];

        let response = self
            .http_client
            .post(GOOGLE_TOKEN_URL)
            .form(&params)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .send()
            .await
            .map_err(|e| WireError::Internal(format!("token request failed: {}", e)))?;

        if !response.status().is_success() {
            let err_text = response.text().await.unwrap_or_default();
            return Err(WireError::Internal(format!(
                "token exchange failed: {}",
                err_text
            )));
        }

        response
            .json::<TokenResponse>()
            .await
            .map_err(|e| WireError::Internal(format!("token parse failed: {}", e)))
    }

    /// Get the service account email.
    pub fn client_email(&self) -> &str {
        &self.credentials.client_email
    }

    /// Get the project ID.
    pub fn project_id(&self) -> &str {
        &self.credentials.project_id
    }
}

/// Scopes for common Google APIs.
pub mod scopes {
    pub const CLOUD_PLATFORM: &str = "https://www.googleapis.com/auth/cloud-platform";
    pub const CLOUD_PLATFORM_READ_ONLY: &str =
        "https://www.googleapis.com/auth/cloud-platform.read-only";
    pub const COMPUTE: &str = "https://www.googleapis.com/auth/compute";
    pub const COMPUTE_READ_ONLY: &str = "https://www.googleapis.com/auth/compute.readonly";
    pub const STORAGE: &str = "https://www.googleapis.com/auth/devstorage.full_control";
    pub const STORAGE_READ_ONLY: &str = "https://www.googleapis.com/auth/devstorage.read_only";
    pub const STORAGE_READ_WRITE: &str = "https://www.googleapis.com/auth/devstorage.read_write";
    pub const DATASTORE: &str = "https://www.googleapis.com/auth/datastore";
    pub const BIGQUERY: &str = "https://www.googleapis.com/auth/bigquery";
    pub const PUBSUB: &str = "https://www.googleapis.com/auth/pubsub";
    pub const SPANNER: &str = "https://www.googleapis.com/auth/spanner";
    pub const FIREBASE: &str = "https://www.googleapis.com/auth/firebase";
    pub const GMAIL: &str = "https://www.googleapis.com/auth/gmail.send";
    pub const GMAIL_READONLY: &str = "https://www.googleapis.com/auth/gmail.readonly";
    pub const CALENDAR: &str = "https://www.googleapis.com/auth/calendar";
    pub const CALENDAR_READONLY: &str = "https://www.googleapis.com/auth/calendar.readonly";
    pub const DRIVE: &str = "https://www.googleapis.com/auth/drive";
    pub const DRIVE_READONLY: &str = "https://www.googleapis.com/auth/drive.readonly";
    pub const SHEETS: &str = "https://www.googleapis.com/auth/spreadsheets";
    pub const SHEETS_READONLY: &str = "https://www.googleapis.com/auth/spreadsheets.readonly";
    pub const ADMIN_DIRECTORY: &str = "https://www.googleapis.com/auth/admin.directory.user";
    pub const IAM: &str = "https://www.googleapis.com/auth/iam";
}

/// Convenience: create authenticator from key file path.
pub fn from_key_file(path: &str) -> WireResult<ServiceAccountAuth> {
    let creds = ServiceAccountCredentials::from_file(path)?;
    ServiceAccountAuth::new(creds)
}

/// Convenience: create authenticator from JSON string.
pub fn from_json(json: &str) -> WireResult<ServiceAccountAuth> {
    let creds = ServiceAccountCredentials::from_json(json)?;
    ServiceAccountAuth::new(creds)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_base64url_encode() {
        let input = b"hello world";
        let encoded = ServiceAccountAuth::base64url_encode(input);
        assert!(!encoded.contains('+'));
        assert!(!encoded.contains('/'));
        assert!(!encoded.contains('='));
    }

    #[test]
    fn test_pem_format() {
        let key = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQD...";
        let pem = ServiceAccountAuth::ensure_pem_format(key);
        assert!(pem.starts_with("-----BEGIN PRIVATE KEY-----"));
        assert!(pem.ends_with("-----END PRIVATE KEY-----"));

        let already_pem = "-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----";
        assert_eq!(
            ServiceAccountAuth::ensure_pem_format(already_pem),
            already_pem
        );
    }
}
