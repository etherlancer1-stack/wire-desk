//! Kali Linux tool manager (Katoolin3-compatible).
//! Catalog sync, listing, and installs via explicit arg arrays (no shell).

use crate::error::{WireError, WireResult};
use crate::models::{KaliInstall, KaliTool, NewKaliInstall};
use crate::repository::Repository;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::{Command, Stdio};
use std::sync::Arc;

/// A tool entry from the catalog JSON.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CatalogTool {
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub description: String,
}

/// The full catalog: category -> list of tools.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct KaliCatalog(pub HashMap<String, Vec<CatalogTool>>);

pub struct KaliManager {
    repo: Arc<Repository>,
}

impl KaliManager {
    pub fn new(repo: Repository) -> Self {
        Self { repo: Arc::new(repo) }
    }

    /// Load the catalog from embedded `kali/tools.json`.
    pub fn load_catalog(&self) -> WireResult<KaliCatalog> {
        let json = include_str!("../../../kali/tools.json");
        serde_json::from_str(json).map_err(|e| {
            WireError::Config(format!("parse kali catalog: {e}"))
        })
    }

    /// Sync the catalog into the DB (idempotent upsert per tool).
    pub fn sync_catalog(&self, catalog: &KaliCatalog) -> WireResult<usize> {
        let mut count = 0;
        for (category, tools) in &catalog.0 {
            for t in tools {
                let tool = KaliTool {
                    id: crate::models::new_id(),
                    name: t.name.clone(),
                    category: category.clone(),
                    command: t.command.clone(),
                    description: t.description.clone(),
                    installed: false,
                    installed_at: None,
                    version: None,
                    created_at: crate::models::utc_now(),
                    updated_at: crate::models::utc_now(),
                };
                self.repo.upsert_kali_tool(&tool)?;
                count += 1;
            }
        }
        Ok(count)
    }

    pub fn list_tools(&self) -> WireResult<Vec<KaliTool>> {
        self.repo.list_kali_tools()
    }

    /// Split a command string into an explicit arg array (whitespace-delimited).
    fn command_args(command: &str) -> Vec<String> {
        command.split_whitespace().map(|s| s.to_string()).collect()
    }

    /// Install a tool: record the attempt, run via explicit arg array (no shell),
    /// capture output + exit code, update the record.
    pub fn install_tool(&self, name: &str) -> WireResult<KaliInstall> {
        let tools = self.repo.list_kali_tools()?;
        let tool = tools
            .into_iter()
            .find(|t| t.name == name)
            .ok_or_else(|| WireError::NotFound(format!("kali tool not found: {name}")))?;

        let args = Self::command_args(&tool.command);
        if args.is_empty() {
            return Err(WireError::Validation(format!("kali tool {name} has no command")));
        }

        let install = self.repo.create_kali_install(&NewKaliInstall {
            tool_name: tool.name.clone(),
            command_json: serde_json::to_string(&args)
                .map_err(|e| WireError::External(format!("serialize args: {e}")))?,
        })?;

        let output = (|| -> WireResult<(Option<i32>, String)> {
            let mut child = Command::new(&args[0])
                .args(&args[1..])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| WireError::External(format!("spawn {}: {e}", name)))?;
            let output = child
                .wait_with_output()
                .map_err(|e| WireError::External(format!("wait {}: {e}", name)))?;
            let code = output.status.code();
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
            Ok((code, combined))
        })();

        match output {
            Ok((exit_code, combined)) => {
                let status = if exit_code == Some(0) {
                    "completed"
                } else {
                    "failed"
                };
                let _ = self
                    .repo
                    .update_kali_install(&install.id, status, &combined, exit_code);
            }
            Err(e) => {
                let _ = self
                    .repo
                    .update_kali_install(&install.id, "failed", &e.to_string(), None);
                return Err(e);
            }
        }

        let installs = self.repo.list_kali_installs()?;
        let updated = installs
            .into_iter()
            .find(|i| i.id == install.id)
            .ok_or_else(|| {
                WireError::NotFound(format!("kali install not found: {}", install.id))
            })?;
        Ok(updated)
    }
}
