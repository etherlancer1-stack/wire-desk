//! Kali Linux tool manager (Katoolin3-compatible).
//! Catalog sync and listing for pre-installed tools only (no auto-install via apt).

use crate::error::{WireError, WireResult};
use crate::models::{KaliInstall, KaliTool, NewKaliInstall};
use crate::repository::Repository;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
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
        Self {
            repo: Arc::new(repo),
        }
    }

    /// Load the catalog from embedded `kali/tools.json`.
    pub fn load_catalog(&self) -> WireResult<KaliCatalog> {
        let json = include_str!("../../../kali/tools.json");
        serde_json::from_str(json)
            .map_err(|e| WireError::Config(format!("parse kali catalog: {e}")))
    }

    /// Sync the catalog into the DB (idempotent upsert per tool).
    /// Tools are marked as pre-installed since we only support pre-installed Kali tools.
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
                    installed: true, // Pre-installed only
                    installed_at: Some(crate::models::utc_now()),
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

    /// Verify a tool is available by checking if its binary exists in PATH.
    pub fn verify_tool(&self, name: &str) -> WireResult<bool> {
        let tools = self.repo.list_kali_tools()?;
        let tool = tools.into_iter().find(|t| t.name == name);
        if let Some(t) = tool {
            // Check if binary exists in PATH
            Ok(std::process::Command::new("which")
                .arg(&t.command)
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false))
        } else {
            Ok(false)
        }
    }

    /// Verify (and record) that a catalog tool is installed in this environment.
    /// Wire Desk only supports pre-installed Kali tooling (no apt auto-install).
    /// Runs `which <command>` (command resolved from the trusted embedded catalog,
    /// never from user input), persists a `kali_installs` record, and returns it.
    pub fn install_tool(&self, name: &str) -> WireResult<KaliInstall> {
        let tools = self.repo.list_kali_tools()?;
        let tool = tools
            .into_iter()
            .find(|t| t.name == name)
            .ok_or_else(|| WireError::NotFound(format!("kali tool not found: {}", name)))?;

        let install = self.repo.create_kali_install(&NewKaliInstall {
            tool_name: tool.name.clone(),
            command_json: serde_json::json!({ "command": tool.command }).to_string(),
        })?;

        let output = std::process::Command::new("which")
            .arg(&tool.command)
            .output();
        let (status, exit_code, output_text) = match output {
            Ok(o) => {
                let code = o.status.code();
                let text = String::from_utf8_lossy(&o.stdout).to_string();
                if o.status.success() {
                    ("installed".to_string(), code, text)
                } else {
                    ("missing".to_string(), code, text)
                }
            }
            Err(e) => ("error".to_string(), None, e.to_string()),
        };
        self.repo
            .update_kali_install(&install.id, &status, &output_text, exit_code)?;
        Ok(KaliInstall {
            status,
            output: output_text,
            exit_code,
            ..install
        })
    }
}
