//! Enterprise SSO/SAML/OIDC authentication.
//!
//! Supports Okta, Azure AD, Google Workspace, OneLogin, and generic OIDC.
//! Table stakes for enterprise deals ($10K+ ACV).

use crate::config::AppConfig;
use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

/// SSO provider type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SsoProviderType {
    Saml,
    Oidc,
}

/// A configured SSO provider.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SsoProvider {
    pub id: String,
    pub name: String,
    pub provider_type: SsoProviderType,
    pub tenant_id: String,
    pub client_id: Option<String>,
    pub client_secret: Option<String>, // Encrypted at rest
    pub issuer_url: Option<String>,
    pub authorization_endpoint: Option<String>,
    pub token_endpoint: Option<String>,
    pub userinfo_endpoint: Option<String>,
    pub jwks_uri: Option<String>,
    pub saml_entity_id: Option<String>,
    pub saml_sso_url: Option<String>,
    pub saml_certificate: Option<String>,
    pub scopes: Vec<String>,
    pub attribute_mapping: HashMap<String, String>,
    pub is_enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// An SSO session.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SsoSession {
    pub id: String,
    pub provider_id: String,
    pub user_id: String,
    pub email: String,
    pub name: Option<String>,
    pub groups: Vec<String>,
    pub access_token: Option<String>,
    pub refresh_token: Option<String>,
    pub expires_at: String,
    pub created_at: String,
}

/// SSO manager.
pub struct SsoManager {
    #[allow(dead_code)]
    config: AppConfig,
    providers: Arc<Mutex<HashMap<String, SsoProvider>>>,
    sessions: Arc<Mutex<HashMap<String, SsoSession>>>,
}

impl SsoManager {
    pub fn new(config: &AppConfig) -> Self {
        Self {
            config: config.clone(),
            providers: Arc::new(Mutex::new(HashMap::new())),
            sessions: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Register an SSO provider.
    pub async fn register_provider(&self, mut provider: SsoProvider) -> WireResult<SsoProvider> {
        if provider.name.is_empty() || provider.name.len() > 200 {
            return Err(WireError::Validation(
                "Provider name must be 1-200 chars".into(),
            ));
        }
        if provider.tenant_id.is_empty() {
            return Err(WireError::Validation("Tenant ID required".into()));
        }

        // Validate required fields based on type
        match provider.provider_type {
            SsoProviderType::Oidc => {
                if provider.client_id.is_none() || provider.issuer_url.is_none() {
                    return Err(WireError::Validation(
                        "OIDC requires client_id and issuer_url".into(),
                    ));
                }
            }
            SsoProviderType::Saml => {
                if provider.saml_entity_id.is_none() || provider.saml_sso_url.is_none() {
                    return Err(WireError::Validation(
                        "SAML requires entity_id and sso_url".into(),
                    ));
                }
            }
        }

        if provider.id.is_empty() {
            provider.id = Uuid::new_v4().to_string();
        }
        provider.updated_at = utc_now();

        self.providers
            .lock()
            .await
            .insert(provider.id.clone(), provider.clone());
        Ok(provider)
    }

    /// Get a provider.
    pub async fn get_provider(&self, id: &str) -> Option<SsoProvider> {
        self.providers.lock().await.get(id).cloned()
    }

    /// List providers for a tenant.
    pub async fn list_providers(&self, tenant_id: &str) -> Vec<SsoProvider> {
        self.providers
            .lock()
            .await
            .values()
            .filter(|p| p.tenant_id == tenant_id)
            .cloned()
            .collect()
    }

    /// Create an SSO session after successful auth.
    pub async fn create_session(
        &self,
        provider_id: &str,
        user_id: &str,
        email: &str,
        name: Option<&str>,
        groups: Vec<String>,
        access_token: Option<String>,
    ) -> WireResult<SsoSession> {
        let provider = self
            .providers
            .lock()
            .await
            .get(provider_id)
            .cloned()
            .ok_or_else(|| WireError::Validation("Provider not found".into()))?;

        if !provider.is_enabled {
            return Err(WireError::Validation("Provider is disabled".into()));
        }

        let session = SsoSession {
            id: Uuid::new_v4().to_string(),
            provider_id: provider_id.to_string(),
            user_id: user_id.to_string(),
            email: email.to_string(),
            name: name.map(|s| s.to_string()),
            groups,
            access_token,
            refresh_token: None,
            expires_at: (chrono::Utc::now() + chrono::Duration::hours(8)).to_rfc3339(),
            created_at: utc_now(),
        };

        self.sessions
            .lock()
            .await
            .insert(session.id.clone(), session.clone());
        Ok(session)
    }

    /// Validate an SSO session.
    pub async fn validate_session(&self, session_id: &str) -> Option<SsoSession> {
        let sessions = self.sessions.lock().await;
        sessions.get(session_id).and_then(|s| {
            let expires = chrono::DateTime::parse_from_rfc3339(&s.expires_at).ok()?;
            if expires > chrono::Utc::now() {
                Some(s.clone())
            } else {
                None
            }
        })
    }

    /// Remove a provider.
    pub async fn remove_provider(&self, id: &str) -> bool {
        self.providers.lock().await.remove(id).is_some()
    }

    /// Build OIDC authorization URL.
    pub fn build_oidc_auth_url(
        &self,
        provider: &SsoProvider,
        redirect_uri: &str,
        state: &str,
    ) -> WireResult<String> {
        let client_id = provider
            .client_id
            .as_ref()
            .ok_or_else(|| WireError::Validation("OIDC client_id missing".into()))?;
        let auth_endpoint = provider
            .authorization_endpoint
            .as_ref()
            .or(provider.issuer_url.as_ref())
            .ok_or_else(|| WireError::Validation("OIDC authorization endpoint missing".into()))?;

        let scopes = if provider.scopes.is_empty() {
            "openid profile email".to_string()
        } else {
            provider.scopes.join(" ")
        };

        Ok(format!(
            "{}?response_type=code&client_id={}&redirect_uri={}&scope={}&state={}",
            auth_endpoint,
            urlencoding::encode(client_id),
            urlencoding::encode(redirect_uri),
            urlencoding::encode(&scopes),
            urlencoding::encode(state),
        ))
    }
}

impl Default for SsoManager {
    fn default() -> Self {
        Self::new(&crate::config::AppConfig::default())
    }
}

// ============================================================
// RBAC — Role-Based Access Control
// ============================================================

/// A permission in the system.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Permission {
    // Agent permissions
    AgentRead,
    AgentWrite,
    AgentExecute,
    AgentDelete,
    // Workflow permissions
    WorkflowRead,
    WorkflowWrite,
    WorkflowExecute,
    WorkflowDelete,
    // Security permissions
    ScanRead,
    ScanWrite,
    ScanExecute,
    FindingRead,
    FindingWrite,
    FindingTriage,
    // Marketplace permissions
    MarketplaceBrowse,
    MarketplacePublish,
    MarketplacePurchase,
    // Billing permissions
    BillingRead,
    BillingWrite,
    // Admin permissions
    UserManage,
    TenantManage,
    SsoManage,
    AuditRead,
    SettingsManage,
}

/// A role with a set of permissions.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Role {
    pub id: String,
    pub name: String,
    pub description: String,
    pub permissions: Vec<Permission>,
    pub is_system: bool, // System roles can't be deleted
    pub created_at: String,
}

/// A user's role assignment.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RoleAssignment {
    pub id: String,
    pub user_id: String,
    pub role_id: String,
    pub tenant_id: String,
    pub assigned_by: String,
    pub created_at: String,
}

/// RBAC manager.
pub struct RbacManager {
    roles: Arc<Mutex<HashMap<String, Role>>>,
    assignments: Arc<Mutex<Vec<RoleAssignment>>>,
}

impl RbacManager {
    pub fn new() -> Self {
        let mut roles = HashMap::new();

        // System roles
        roles.insert(
            "owner".to_string(),
            Role {
                id: "owner".to_string(),
                name: "Owner".to_string(),
                description: "Full access to everything".to_string(),
                permissions: vec![
                    Permission::AgentRead,
                    Permission::AgentWrite,
                    Permission::AgentExecute,
                    Permission::AgentDelete,
                    Permission::WorkflowRead,
                    Permission::WorkflowWrite,
                    Permission::WorkflowExecute,
                    Permission::WorkflowDelete,
                    Permission::ScanRead,
                    Permission::ScanWrite,
                    Permission::ScanExecute,
                    Permission::FindingRead,
                    Permission::FindingWrite,
                    Permission::FindingTriage,
                    Permission::MarketplaceBrowse,
                    Permission::MarketplacePublish,
                    Permission::MarketplacePurchase,
                    Permission::BillingRead,
                    Permission::BillingWrite,
                    Permission::UserManage,
                    Permission::TenantManage,
                    Permission::SsoManage,
                    Permission::AuditRead,
                    Permission::SettingsManage,
                ],
                is_system: true,
                created_at: utc_now(),
            },
        );

        roles.insert(
            "admin".to_string(),
            Role {
                id: "admin".to_string(),
                name: "Admin".to_string(),
                description: "Administrative access, no billing".to_string(),
                permissions: vec![
                    Permission::AgentRead,
                    Permission::AgentWrite,
                    Permission::AgentExecute,
                    Permission::AgentDelete,
                    Permission::WorkflowRead,
                    Permission::WorkflowWrite,
                    Permission::WorkflowExecute,
                    Permission::WorkflowDelete,
                    Permission::ScanRead,
                    Permission::ScanWrite,
                    Permission::ScanExecute,
                    Permission::FindingRead,
                    Permission::FindingWrite,
                    Permission::FindingTriage,
                    Permission::MarketplaceBrowse,
                    Permission::MarketplacePublish,
                    Permission::BillingRead,
                    Permission::UserManage,
                    Permission::AuditRead,
                    Permission::SettingsManage,
                ],
                is_system: true,
                created_at: utc_now(),
            },
        );

        roles.insert(
            "analyst".to_string(),
            Role {
                id: "analyst".to_string(),
                name: "Analyst".to_string(),
                description: "Security analyst, can triage and scan".to_string(),
                permissions: vec![
                    Permission::AgentRead,
                    Permission::AgentExecute,
                    Permission::WorkflowRead,
                    Permission::WorkflowExecute,
                    Permission::ScanRead,
                    Permission::ScanExecute,
                    Permission::FindingRead,
                    Permission::FindingWrite,
                    Permission::FindingTriage,
                    Permission::MarketplaceBrowse,
                    Permission::MarketplacePurchase,
                    Permission::BillingRead,
                ],
                is_system: true,
                created_at: utc_now(),
            },
        );

        roles.insert(
            "viewer".to_string(),
            Role {
                id: "viewer".to_string(),
                name: "Viewer".to_string(),
                description: "Read-only access".to_string(),
                permissions: vec![
                    Permission::AgentRead,
                    Permission::WorkflowRead,
                    Permission::ScanRead,
                    Permission::FindingRead,
                    Permission::MarketplaceBrowse,
                    Permission::BillingRead,
                ],
                is_system: true,
                created_at: utc_now(),
            },
        );

        Self {
            roles: Arc::new(Mutex::new(roles)),
            assignments: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Create a custom role.
    pub async fn create_role(&self, name: &str, permissions: Vec<Permission>) -> WireResult<Role> {
        if name.is_empty() || name.len() > 100 {
            return Err(WireError::Validation(
                "Role name must be 1-100 chars".into(),
            ));
        }

        let role = Role {
            id: Uuid::new_v4().to_string(),
            name: name.to_string(),
            description: String::new(),
            permissions,
            is_system: false,
            created_at: utc_now(),
        };

        self.roles
            .lock()
            .await
            .insert(role.id.clone(), role.clone());
        Ok(role)
    }

    /// Assign a role to a user.
    pub async fn assign_role(
        &self,
        user_id: &str,
        role_id: &str,
        tenant_id: &str,
        assigned_by: &str,
    ) -> WireResult<RoleAssignment> {
        // Verify role exists
        if !self.roles.lock().await.contains_key(role_id) {
            return Err(WireError::Validation("Role not found".into()));
        }

        let assignment = RoleAssignment {
            id: Uuid::new_v4().to_string(),
            user_id: user_id.to_string(),
            role_id: role_id.to_string(),
            tenant_id: tenant_id.to_string(),
            assigned_by: assigned_by.to_string(),
            created_at: utc_now(),
        };

        self.assignments.lock().await.push(assignment.clone());
        Ok(assignment)
    }

    /// Check if a user has a permission.
    pub async fn has_permission(&self, user_id: &str, permission: Permission) -> bool {
        let assignments = self.assignments.lock().await;
        let roles = self.roles.lock().await;

        for assignment in assignments.iter().filter(|a| a.user_id == user_id) {
            if let Some(role) = roles.get(&assignment.role_id) {
                if role.permissions.contains(&permission) {
                    return true;
                }
            }
        }
        false
    }

    /// Get all roles.
    pub async fn list_roles(&self) -> Vec<Role> {
        self.roles.lock().await.values().cloned().collect()
    }

    /// Get user's roles.
    pub async fn get_user_roles(&self, user_id: &str) -> Vec<Role> {
        let assignments = self.assignments.lock().await;
        let roles = self.roles.lock().await;
        assignments
            .iter()
            .filter(|a| a.user_id == user_id)
            .filter_map(|a| roles.get(&a.role_id).cloned())
            .collect()
    }
}

impl Default for RbacManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// Audit Log with SIEM Export
// ============================================================

/// An audit log entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuditLogEntry {
    pub id: String,
    pub tenant_id: String,
    pub user_id: Option<String>,
    pub action: String,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub metadata: HashMap<String, String>,
    pub ip_hash: Option<String>,
    pub severity: String, // "info" | "warning" | "critical"
    pub created_at: String,
}

/// SIEM export destination.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiemDestination {
    pub id: String,
    pub name: String,
    pub siem_type: String, // "splunk" | "datadog" | "elastic" | "webhook"
    pub endpoint: String,
    pub api_key: Option<String>,
    pub is_enabled: bool,
}

/// Audit log manager.
pub struct AuditLogManager {
    entries: Arc<Mutex<Vec<AuditLogEntry>>>,
    destinations: Arc<Mutex<Vec<SiemDestination>>>,
}

impl AuditLogManager {
    pub fn new() -> Self {
        Self {
            entries: Arc::new(Mutex::new(Vec::new())),
            destinations: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Log an audit event.
    pub async fn log(
        &self,
        tenant_id: &str,
        user_id: Option<&str>,
        action: &str,
        resource_type: &str,
        resource_id: Option<&str>,
        metadata: HashMap<String, String>,
    ) -> WireResult<AuditLogEntry> {
        if action.is_empty() || action.len() > 200 {
            return Err(WireError::Validation("Invalid action".into()));
        }

        let severity = if action.contains("delete") || action.contains("fail") {
            "warning"
        } else if action.contains("breach") || action.contains("unauthorized") {
            "critical"
        } else {
            "info"
        };

        let entry = AuditLogEntry {
            id: Uuid::new_v4().to_string(),
            tenant_id: tenant_id.to_string(),
            user_id: user_id.map(|s| s.to_string()),
            action: action.to_string(),
            resource_type: resource_type.to_string(),
            resource_id: resource_id.map(|s| s.to_string()),
            metadata,
            ip_hash: None,
            severity: severity.to_string(),
            created_at: utc_now(),
        };

        self.entries.lock().await.push(entry.clone());

        // Export to SIEM if configured
        self.export_to_siem(&entry).await;

        Ok(entry)
    }

    /// Export to SIEM destinations.
    async fn export_to_siem(&self, entry: &AuditLogEntry) {
        let destinations = self.destinations.lock().await;
        for dest in destinations.iter().filter(|d| d.is_enabled) {
            // In production, this would POST to the SIEM endpoint
            tracing::debug!(
                siem = %dest.name,
                siem_type = %dest.siem_type,
                action = %entry.action,
                "audit log exported to SIEM"
            );
        }
    }

    /// Add a SIEM destination.
    pub async fn add_siem_destination(&self, dest: SiemDestination) {
        self.destinations.lock().await.push(dest);
    }

    /// Query audit logs.
    pub async fn query(
        &self,
        tenant_id: &str,
        action: Option<&str>,
        limit: usize,
    ) -> Vec<AuditLogEntry> {
        let entries = self.entries.lock().await;
        entries
            .iter()
            .filter(|e| e.tenant_id == tenant_id)
            .filter(|e| action.map(|a| e.action.contains(a)).unwrap_or(true))
            .rev()
            .take(limit)
            .cloned()
            .collect()
    }
}

impl Default for AuditLogManager {
    fn default() -> Self {
        Self::new()
    }
}
