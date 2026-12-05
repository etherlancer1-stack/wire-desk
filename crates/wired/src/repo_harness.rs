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
    /// Full-depth clones (true) vs shallow --depth 1 (false).
    full_depth: bool,
    /// Per-clone hard timeout in seconds (0 = no timeout).
    clone_timeout_secs: u64,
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
        // Full depth by default; WIREDESK_REPO_SHALLOW=1 opts into --depth 1.
        let full_depth = std::env::var("WIREDESK_REPO_SHALLOW")
            .map(|v| v != "1" && !v.eq_ignore_ascii_case("true"))
            .unwrap_or(true);
        let clone_timeout_secs = std::env::var("WIREDESK_REPO_CLONE_TIMEOUT")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(600);
        let mut records = HashMap::new();
        for r in build_catalog() {
            records.insert(r.id.clone(), RepoRecord::from_catalog(&r));
        }
        Self {
            records: Arc::new(Mutex::new(records)),
            base_dir,
            max_concurrent,
            full_depth,
            clone_timeout_secs,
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
        let depth = if self.full_depth {
            String::new()
        } else {
            "--depth 1 ".to_string()
        };
        format!(
            "git clone {} {} {}",
            depth,
            rec.url,
            self.target_dir(&rec.id).display()
        )
    }

    /// Actually clone a repo into the base dir (full depth by default) and update
    /// its lifecycle state. Idempotent: an existing valid clone is a no-op success.
    pub async fn clone(&self, id: &str) -> WireResult<RepoRecord> {
        let (url, target) = {
            let records = self.records.lock().await;
            let rec = records
                .get(id)
                .ok_or_else(|| WireError::NotFound("repo not found".into()))?;
            (rec.url.clone(), self.target_dir(id))
        };
        self.mark_cloning(id).await?;
        std::fs::create_dir_all(&target)
            .map_err(|e| WireError::Internal(format!("create repo dir: {e}")))?;

        let full_depth = self.full_depth;
        let timeout = self.clone_timeout_secs;
        let target_for_log = target.display().to_string();

        let join = tokio::task::spawn_blocking(move || -> Result<(), String> {
            if target.join(".git").exists() {
                return Ok(());
            }
            let mut cmd = std::process::Command::new("git");
            cmd.arg("clone").arg("--quiet");
            if !full_depth {
                cmd.arg("--depth").arg("1");
            }
            cmd.arg(&url).arg(&target);
            cmd.env("GIT_TERMINAL_PROMPT", "0");
            cmd.env("GIT_ASKPASS", "/bin/true");
            let output = cmd.output().map_err(|e| format!("spawn git: {e}"))?;
            if output.status.success() {
                Ok(())
            } else {
                Err(String::from_utf8_lossy(&output.stderr).trim().to_string())
            }
        });

        let outcome: Result<(), String> = if timeout > 0 {
            match tokio::time::timeout(std::time::Duration::from_secs(timeout), join).await {
                Ok(join_res) => join_res.unwrap_or_else(|e| Err(e.to_string())),
                Err(_) => Err("clone timed out".to_string()),
            }
        } else {
            join.await.unwrap_or_else(|e| Err(e.to_string()))
        };

        match outcome {
            Ok(()) => self.mark_cloned(id, &target_for_log).await,
            Err(e) => {
                let _ = self.mark_failed(id, &e).await;
                Err(WireError::External(format!("clone failed: {e}")))
            }
        }
    }

    /// Clone every catalogued repo sequentially; returns the final records.
    /// Failed repos are represented with state = Failed (no early abort).
    pub async fn clone_all(&self) -> WireResult<Vec<RepoRecord>> {
        let ids: Vec<String> = self.records.lock().await.keys().cloned().collect();
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            match self.clone(&id).await {
                Ok(rec) => out.push(rec),
                Err(_) => {
                    if let Some(rec) = self.get(&id).await {
                        out.push(rec);
                    }
                }
            }
        }
        Ok(out)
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
