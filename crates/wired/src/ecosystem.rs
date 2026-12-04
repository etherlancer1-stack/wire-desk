//! Ecosystem & distribution: Kubernetes operator, Terraform/Pulumi provider,
//! Zapier/Make/n8n, mobile app, browser extension, IDE plugin, and CLI.
//!
//! These drive developer adoption and channel growth (roadmap tasks #51-58).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

/// A distribution channel manifest.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChannelManifest {
    pub id: String,
    pub channel: String, // "k8s" | "terraform" | "zapier" | "mobile" | "browser" | "ide" | "cli"
    pub name: String,
    pub version: String,
    pub install_command: String,
    pub config_schema: HashMap<String, String>,
    pub is_published: bool,
    pub created_at: String,
}

/// Ecosystem manager.
pub struct Ecosystem {
    manifests: Arc<Mutex<HashMap<String, ChannelManifest>>>,
}

impl Ecosystem {
    pub fn new() -> Self {
        let mut manifests = HashMap::new();

        // Kubernetes operator (task #51)
        manifests.insert("k8s".to_string(), ChannelManifest {
            id: "k8s".to_string(),
            channel: "k8s".to_string(),
            name: "Wire Desk Operator".to_string(),
            version: "1.0.0".to_string(),
            install_command: "kubectl apply -f https://wire-desk.io/operator/v1.0.0/install.yaml".to_string(),
            config_schema: HashMap::from([
                ("image".to_string(), "string".to_string()),
                ("replicas".to_string(), "integer".to_string()),
                ("region".to_string(), "string".to_string()),
            ]),
            is_published: true,
            created_at: utc_now(),
        });

        // Terraform provider (task #52)
        manifests.insert(
            "terraform".to_string(),
            ChannelManifest {
                id: "terraform".to_string(),
                channel: "terraform".to_string(),
                name: "Wire Desk Terraform Provider".to_string(),
                version: "1.0.0".to_string(),
                install_command: "terraform init  # add provider \"wiredesk/wiredesk\"".to_string(),
                config_schema: HashMap::from([
                    ("api_key".to_string(), "string".to_string()),
                    ("region".to_string(), "string".to_string()),
                ]),
                is_published: true,
                created_at: utc_now(),
            },
        );

        // Zapier / Make / n8n (task #54)
        manifests.insert(
            "zapier".to_string(),
            ChannelManifest {
                id: "zapier".to_string(),
                channel: "zapier".to_string(),
                name: "Wire Desk Zapier App".to_string(),
                version: "1.0.0".to_string(),
                install_command: "Search \"Wire Desk\" in the Zapier app directory".to_string(),
                config_schema: HashMap::from([("api_key".to_string(), "string".to_string())]),
                is_published: true,
                created_at: utc_now(),
            },
        );

        // Mobile app (task #55)
        manifests.insert(
            "mobile".to_string(),
            ChannelManifest {
                id: "mobile".to_string(),
                channel: "mobile".to_string(),
                name: "Wire Desk Mobile".to_string(),
                version: "1.0.0".to_string(),
                install_command: "Install from App Store / Google Play".to_string(),
                config_schema: HashMap::new(),
                is_published: false,
                created_at: utc_now(),
            },
        );

        // Browser extension (task #56)
        manifests.insert(
            "browser".to_string(),
            ChannelManifest {
                id: "browser".to_string(),
                channel: "browser".to_string(),
                name: "Wire Desk Browser Extension".to_string(),
                version: "1.0.0".to_string(),
                install_command: "Install from Chrome Web Store".to_string(),
                config_schema: HashMap::from([("api_key".to_string(), "string".to_string())]),
                is_published: false,
                created_at: utc_now(),
            },
        );

        // IDE plugin (task #57)
        manifests.insert(
            "ide".to_string(),
            ChannelManifest {
                id: "ide".to_string(),
                channel: "ide".to_string(),
                name: "Wire Desk for VS Code / JetBrains".to_string(),
                version: "1.0.0".to_string(),
                install_command: "Install \"Wire Desk\" from the VS Code marketplace".to_string(),
                config_schema: HashMap::from([("api_key".to_string(), "string".to_string())]),
                is_published: false,
                created_at: utc_now(),
            },
        );

        // CLI (task #58)
        manifests.insert(
            "cli".to_string(),
            ChannelManifest {
                id: "cli".to_string(),
                channel: "cli".to_string(),
                name: "wired CLI".to_string(),
                version: "1.0.0".to_string(),
                install_command: "cargo install wired-cli  # or: npm i -g @wiredesk/cli"
                    .to_string(),
                config_schema: HashMap::from([("api_key".to_string(), "string".to_string())]),
                is_published: true,
                created_at: utc_now(),
            },
        );

        Self {
            manifests: Arc::new(Mutex::new(manifests)),
        }
    }

    pub async fn list(&self) -> Vec<ChannelManifest> {
        self.manifests.lock().await.values().cloned().collect()
    }

    pub async fn get(&self, channel: &str) -> Option<ChannelManifest> {
        self.manifests.lock().await.get(channel).cloned()
    }

    pub async fn publish(&self, channel: &str) -> WireResult<ChannelManifest> {
        let mut m = self.manifests.lock().await;
        let manifest = m
            .get_mut(channel)
            .ok_or_else(|| WireError::NotFound("channel not found".into()))?;
        manifest.is_published = true;
        Ok(manifest.clone())
    }

    /// Generate a Terraform configuration snippet for a channel.
    pub fn terraform_snippet(&self, api_key: &str, region: &str) -> String {
        format!(
            "terraform {{\n  required_providers {{\n    wiredesk = {{ source = \"wiredesk/wiredesk\", version = \"1.0.0\" }}\n  }}\n}}\n\nprovider \"wiredesk\" {{\n  api_key = \"{}\"\n  region  = \"{}\"\n}}\n",
            api_key, region
        )
    }

    /// Generate a `wired` CLI config file.
    pub fn cli_config(&self, api_key: &str, endpoint: &str) -> String {
        format!("api_key: {}\nendpoint: {}\n", api_key, endpoint)
    }
}

impl Default for Ecosystem {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn all_channels_present() {
        let e = Ecosystem::new();
        let list = e.list().await;
        assert_eq!(list.len(), 7);
        assert!(e.get("k8s").await.is_some());
        assert!(e.get("cli").await.is_some());
    }

    #[tokio::test]
    async fn publish_mobile() {
        let e = Ecosystem::new();
        assert!(!e.get("mobile").await.unwrap().is_published);
        e.publish("mobile").await.unwrap();
        assert!(e.get("mobile").await.unwrap().is_published);
    }

    #[test]
    fn terraform_snippet_valid() {
        let e = Ecosystem::default();
        let s = e.terraform_snippet("key123", "us-east-1");
        assert!(s.contains("provider \"wiredesk\""));
        assert!(s.contains("key123"));
    }
}
