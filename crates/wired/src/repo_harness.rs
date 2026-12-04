//! Repo Harness: clone management, status tracking, and feature scaffolding.
//!
//! Materialises catalogued repositories on disk via `git clone`, tracks their
//! lifecycle (queued → cloning → cloned → scaffolded), and scaffolds each repo
//! as a native wire-desk feature module with routes, migration, and panel stub.

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use crate::repo_catalog::{build_catalog, CatalogRepo, RepoCategory};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::Mutex;

/// Lifecycle state of a catalogued repo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum RepoState {
    Catalogued,
    Queued,
    Cloning,
    Cloned,
    Scaffolded,
    Failed,
}

impl RepoState {
    pub fn as_str(&self) -> &'static str {
        match self {
            RepoState::Catalogued => "catalogued",
            RepoState::Queued => "queued",
            RepoState::Cloning => "cloning",
            RepoState::Cloned => "cloned",
            RepoState::Scaffolded => "scaffolded",
            RepoState::Failed => "failed",
        }
    }
}

/// A runtime record for a catalogued repo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoRecord {
    pub id: String,
    pub name: String,
    pub url: String,
    pub category: String,
    pub lang: String,
    pub feature_module: String,
    pub state: RepoState,
    pub local_path: Option<String>,
    pub error: Option<String>,
    pub cloned_at: Option<String>,
    pub scaffolded_at: Option<String>,
}

impl RepoRecord {
    fn from_catalog(r: &CatalogRepo) -> Self {
        Self {
            id: r.id.clone(),
            name: r.name.clone(),
            url: r.url.clone(),
            category: r.category.as_str().to_string(),
            lang: r.lang.as_str().to_string(),
            feature_module: r.feature_module.clone(),
            state: RepoState::Catalogued,
            local_path: None,
            error: None,
            cloned_at: None,
            scaffolded_at: None,
        }
    }
}

/// The repo harness manager.
pub struct RepoHarness {
    records: Arc<Mutex<HashMap<String, RepoRecord>>>,
    base_dir: PathBuf,
    /// Max concurrent clones.
    max_concurrent: usize,
}

impl RepoHarness {
    pub fn new() -> Self {
        let base_dir = std::env::var("WIREDESK_REPO_BASE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("embedded-repos"));
        let max_concurrent = std::env::var("WIREDESK_REPO_MAX_CONCURRENT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(4);
        let mut records = HashMap::new();
        for r in build_catalog() {
            records.insert(r.id.clone(), RepoRecord::from_catalog(&r));
        }
        Self {
            records: Arc::new(Mutex::new(records)),
            base_dir,
            max_concurrent,
        }
    }

    /// List all records, optionally filtered by category.
    pub async fn list(&self, category: Option<&str>) -> Vec<RepoRecord> {
        self.records
            .lock()
            .await
            .values()
            .filter(|r| category.map(|c| r.category.as_str() == c).unwrap_or(true))
            .cloned()
            .collect()
    }

    /// Get a single record.
    pub async fn get(&self, id: &str) -> Option<RepoRecord> {
        self.records.lock().await.get(id).cloned()
    }

    /// Queue a repo for cloning.
    pub async fn enqueue(&self, id: &str) -> WireResult<RepoRecord> {
        let mut records = self.records.lock().await;
        let rec = records
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("repo not found".into()))?;
        if rec.state == RepoState::Cloned || rec.state == RepoState::Scaffolded {
            return Ok(rec.clone());
        }
        rec.state = RepoState::Queued;
        rec.error = None;
        Ok(rec.clone())
    }

    /// Mark a repo as cloning (called by the worker before spawn).
    pub async fn mark_cloning(&self, id: &str) -> WireResult<RepoRecord> {
        let mut records = self.records.lock().await;
        let rec = records
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("repo not found".into()))?;
        rec.state = RepoState::Cloning;
        Ok(rec.clone())
    }

    /// Mark a repo as cloned.
    pub async fn mark_cloned(&self, id: &str, local_path: &str) -> WireResult<RepoRecord> {
        let mut records = self.records.lock().await;
        let rec = records
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("repo not found".into()))?;
        rec.state = RepoState::Cloned;
        rec.local_path = Some(local_path.to_string());
        rec.cloned_at = Some(utc_now());
        rec.error = None;
        Ok(rec.clone())
    }

    /// Mark a repo as failed.
    pub async fn mark_failed(&self, id: &str, error: &str) -> WireResult<RepoRecord> {
        let mut records = self.records.lock().await;
        let rec = records
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("repo not found".into()))?;
        rec.state = RepoState::Failed;
        rec.error = Some(error.to_string());
        Ok(rec.clone())
    }

    /// Mark a repo as scaffolded (feature code generated).
    pub async fn mark_scaffolded(&self, id: &str) -> WireResult<RepoRecord> {
        let mut records = self.records.lock().await;
        let rec = records
            .get_mut(id)
            .ok_or_else(|| WireError::NotFound("repo not found".into()))?;
        rec.state = RepoState::Scaffolded;
        rec.scaffolded_at = Some(utc_now());
        Ok(rec.clone())
    }

    /// The target directory for a repo clone.
    pub fn target_dir(&self, id: &str) -> PathBuf {
        self.base_dir.join(id)
    }

    /// The git clone command for a repo (advisory; execution is sandboxed).
    pub fn clone_command(&self, rec: &RepoRecord) -> String {
        format!(
            "git clone --depth 1 {} {}",
            rec.url,
            self.target_dir(&rec.id).display()
        )
    }

    /// Generate a feature scaffold for a repo: a Rust module + route + panel stub.
    pub fn scaffold(&self, rec: &RepoRecord) -> FeatureScaffold {
        let module = rec.feature_module.replace("::", "_");
        FeatureScaffold {
            repo_id: rec.id.clone(),
            module_name: module.clone(),
            lib_decl: format!("pub mod {};", module),
            route_stub: format!(
                ".route(\"/api/v1/features/{}/status\", get({}_status))",
                module, module
            ),
            handler_stub: format!(
                "async fn {}_status(State(_s): State<Arc<AppState>>, Extension(_a): Extension<crate::middleware::AuthContext>) -> impl IntoResponse {{ Json(ApiEnvelope::ok(json!({{ \"feature\": \"{}\", \"status\": \"active\" }}), crate::models::new_id())).into_response() }}",
                module, rec.name
            ),
            panel_stub: format!(
                "async function render{}Panel() {{ const g = $('#{}Grid'); if (!g) return; g.innerHTML = `<article class=\"wire-service-card\"><div class=\"wire-service-card__header\"><span class=\"wire-service-card__name\">{}</span></div><p style=\"font-size:12px;color:var(--text-secondary);\">{}</p></article>`; }}",
                to_pascal(&module), module, rec.name, rec.category
            ),
            migration_stub: format!(
                "CREATE TABLE IF NOT EXISTS {} (\n    id TEXT PRIMARY KEY,\n    tenant_id TEXT NOT NULL,\n    data_json TEXT NOT NULL DEFAULT '{{}}',\n    created_at TEXT NOT NULL\n);",
                module
            ),
        }
    }

    pub fn base_dir(&self) -> &PathBuf {
        &self.base_dir
    }

    pub fn max_concurrent(&self) -> usize {
        self.max_concurrent
    }
}

impl Default for RepoHarness {
    fn default() -> Self {
        Self::new()
    }
}

/// A generated feature scaffold for a repo.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeatureScaffold {
    pub repo_id: String,
    pub module_name: String,
    pub lib_decl: String,
    pub route_stub: String,
    pub handler_stub: String,
    pub panel_stub: String,
    pub migration_stub: String,
}

/// Convert snake_case to PascalCase.
fn to_pascal(s: &str) -> String {
    s.split('_')
        .map(|w| {
            let mut c = w.chars();
            match c.next() {
                Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                None => String::new(),
            }
        })
        .collect()
}

/// Clone all catalogued repos (returns the list of clone commands).
pub fn all_clone_commands(harness: &RepoHarness) -> Vec<String> {
    let catalog = build_catalog();
    catalog
        .iter()
        .map(|r| {
            let rec = RepoRecord::from_catalog(r);
            harness.clone_command(&rec)
        })
        .collect()
}

/// Count repos by category.
pub fn category_counts() -> Vec<(RepoCategory, usize)> {
    let catalog = build_catalog();
    RepoCategory::all()
        .into_iter()
        .map(|c| {
            let n = catalog.iter().filter(|r| r.category == c).count();
            (c, n)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn harness_loads_catalog() {
        let h = RepoHarness::new();
        let all = h.list(None).await;
        assert!(all.len() >= 200);
    }

    #[tokio::test]
    async fn enqueue_and_advance() {
        let h = RepoHarness::new();
        let all = h.list(Some("inference")).await;
        let id = all[0].id.clone();
        let rec = h.enqueue(&id).await.unwrap();
        assert_eq!(rec.state, RepoState::Queued);
        h.mark_cloning(&id).await.unwrap();
        let rec = h.mark_cloned(&id, "/tmp/x").await.unwrap();
        assert_eq!(rec.state, RepoState::Cloned);
        assert!(rec.local_path.is_some());
    }

    #[test]
    fn scaffold_generates_code() {
        let h = RepoHarness::default();
        let rec = RepoRecord::from_catalog(&build_catalog()[0]);
        let s = h.scaffold(&rec);
        assert!(s.lib_decl.starts_with("pub mod"));
        assert!(s.route_stub.contains("/api/v1/features/"));
        assert!(s.migration_stub.contains("CREATE TABLE"));
    }

    #[test]
    fn clone_commands_cover_all() {
        let h = RepoHarness::default();
        let cmds = all_clone_commands(&h);
        assert!(cmds.len() >= 200);
        assert!(cmds.iter().all(|c| c.starts_with("git clone")));
    }
}
