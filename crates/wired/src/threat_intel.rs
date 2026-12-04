//! Threat intelligence integration & SBOM generation.
//!
//! Maps real-time threat feeds (MITRE ATT&CK, Sigma rules, CTI) to customer
//! assets, and generates a software bill of materials with vulnerable
//! dependency flagging (roadmap tasks #21, #24).

use crate::error::{WireError, WireResult};
use crate::models::utc_now;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

// ============================================================
// Threat Intelligence (task #21)
// ============================================================

/// A threat intelligence indicator.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThreatIndicator {
    pub id: String,
    pub ioc_type: String, // "ip" | "domain" | "hash" | "url" | "cve"
    pub value: String,
    pub threat_type: String, // "malware" | "c2" | "phishing" | "exploit"
    pub severity: String,    // "low" | "medium" | "high" | "critical"
    pub confidence: f32,     // 0.0-1.0
    pub source: String,      // "mitre" | "sigma" | "cti" | "internal"
    pub mitre_techniques: Vec<String>,
    pub first_seen: String,
    pub last_seen: String,
    pub tags: Vec<String>,
}

/// A mapping of a threat indicator to an affected asset.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetThreatMatch {
    pub id: String,
    pub indicator_id: String,
    pub asset_id: String,
    pub asset_type: String, // "host" | "domain" | "service" | "repo"
    pub match_reason: String,
    pub detected_at: String,
}

/// Threat intelligence manager.
pub struct ThreatIntelManager {
    indicators: Arc<Mutex<HashMap<String, ThreatIndicator>>>,
    matches: Arc<Mutex<Vec<AssetThreatMatch>>>,
}

impl ThreatIntelManager {
    pub fn new() -> Self {
        Self {
            indicators: Arc::new(Mutex::new(HashMap::new())),
            matches: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Ingest a threat indicator.
    pub async fn ingest(&self, mut ind: ThreatIndicator) -> WireResult<ThreatIndicator> {
        if ind.value.is_empty() {
            return Err(WireError::Validation("indicator value required".into()));
        }
        ind.confidence = ind.confidence.clamp(0.0, 1.0);
        if ind.id.is_empty() {
            ind.id = Uuid::new_v4().to_string();
        }
        if ind.first_seen.is_empty() {
            ind.first_seen = utc_now();
        }
        ind.last_seen = utc_now();
        self.indicators
            .lock()
            .await
            .insert(ind.id.clone(), ind.clone());
        Ok(ind)
    }

    /// Match indicators against a set of assets.
    pub async fn match_assets(&self, assets: Vec<(String, String)>) -> Vec<AssetThreatMatch> {
        // assets: (asset_id, asset_type) — matching is by value substring.
        let indicators = self.indicators.lock().await;
        let mut matches = Vec::new();
        for (asset_id, asset_type) in &assets {
            for ind in indicators.values() {
                let reason = match ind.ioc_type.as_str() {
                    "domain" | "url" if asset_type == "domain" && ind.value.contains(asset_id) => {
                        Some(format!("domain indicator {} matches asset", ind.value))
                    }
                    "ip" if asset_type == "host" && ind.value == *asset_id => {
                        Some("IP indicator matches host".to_string())
                    }
                    "cve" if asset_type == "service" && ind.value == *asset_id => {
                        Some("CVE indicator matches service".to_string())
                    }
                    _ => None,
                };
                if let Some(r) = reason {
                    matches.push(AssetThreatMatch {
                        id: Uuid::new_v4().to_string(),
                        indicator_id: ind.id.clone(),
                        asset_id: asset_id.clone(),
                        asset_type: asset_type.clone(),
                        match_reason: r,
                        detected_at: utc_now(),
                    });
                }
            }
        }
        drop(indicators);
        self.matches.lock().await.extend(matches.clone());
        matches
    }

    /// List indicators, optionally filtered by severity.
    pub async fn list(&self, min_severity: Option<&str>) -> Vec<ThreatIndicator> {
        let rank = |s: &str| match s {
            "low" => 0,
            "medium" => 1,
            "high" => 2,
            "critical" => 3,
            _ => 0,
        };
        let min = min_severity.map(rank).unwrap_or(0);
        self.indicators
            .lock()
            .await
            .values()
            .filter(|i| rank(&i.severity) >= min)
            .cloned()
            .collect()
    }

    /// List asset matches.
    pub async fn matches(&self) -> Vec<AssetThreatMatch> {
        self.matches.lock().await.clone()
    }

    /// Load a built-in Sigma-style rule set as indicators.
    pub async fn load_sigma_rules(&self) -> usize {
        let rules = vec![
            (
                "sigma-suspicious-powershell",
                "T1059.001",
                "PowerShell execution",
            ),
            ("sigma-mimikatz", "T1003", "Credential dumping"),
            ("sigma-lateral-movement", "T1021", "Remote services"),
            ("sigma-c2-beacon", "T1071", "Application layer protocol"),
        ];
        let mut count = 0;
        for (name, technique, desc) in rules {
            let ind = ThreatIndicator {
                id: String::new(),
                ioc_type: "cve".to_string(),
                value: name.to_string(),
                threat_type: "exploit".to_string(),
                severity: "high".to_string(),
                confidence: 0.8,
                source: "sigma".to_string(),
                mitre_techniques: vec![technique.to_string()],
                first_seen: String::new(),
                last_seen: String::new(),
                tags: vec![desc.to_string()],
            };
            self.ingest(ind).await.ok();
            count += 1;
        }
        count
    }
}

impl Default for ThreatIntelManager {
    fn default() -> Self {
        Self::new()
    }
}

// ============================================================
// SBOM Generation (task #24)
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SbomComponent {
    pub name: String,
    pub version: String,
    pub ecosystem: String, // "npm" | "cargo" | "pypi" | "go" | "maven"
    pub license: Option<String>,
    pub purl: String, // package URL
    pub vulnerabilities: Vec<ComponentVuln>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentVuln {
    pub cve: String,
    pub severity: String,
    pub fixed_version: Option<String>,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sbom {
    pub id: String,
    pub project: String,
    pub components: Vec<SbomComponent>,
    pub total_components: usize,
    pub vulnerable_components: usize,
    pub generated_at: String,
    pub format: String, // "spdx" | "cyclonedx"
}

/// SBOM manager.
pub struct SbomManager {
    sboms: Arc<Mutex<HashMap<String, Sbom>>>,
}

impl SbomManager {
    pub fn new() -> Self {
        Self {
            sboms: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// Generate an SBOM from a component list.
    pub async fn generate(
        &self,
        project: &str,
        components: Vec<SbomComponent>,
    ) -> WireResult<Sbom> {
        if project.is_empty() {
            return Err(WireError::Validation("project name required".into()));
        }
        let total = components.len();
        let vulnerable = components
            .iter()
            .filter(|c| !c.vulnerabilities.is_empty())
            .count();
        let sbom = Sbom {
            id: Uuid::new_v4().to_string(),
            project: project.to_string(),
            components,
            total_components: total,
            vulnerable_components: vulnerable,
            generated_at: utc_now(),
            format: "cyclonedx".to_string(),
        };
        self.sboms
            .lock()
            .await
            .insert(sbom.id.clone(), sbom.clone());
        Ok(sbom)
    }

    /// Export an SBOM as CycloneDX JSON.
    pub fn to_cyclonedx(sbom: &Sbom) -> serde_json::Value {
        json!({
            "bomFormat": "CycloneDX",
            "specVersion": "1.5",
            "metadata": { "timestamp": sbom.generated_at, "component": { "name": sbom.project, "type": "application" } },
            "components": sbom.components.iter().map(|c| json!({
                "type": "library",
                "name": c.name,
                "version": c.version,
                "purl": c.purl,
                "licenses": c.license.as_ref().map(|l| json!([{ "license": { "id": l } }])),
            })).collect::<Vec<_>>(),
        })
    }

    pub async fn get(&self, id: &str) -> Option<Sbom> {
        self.sboms.lock().await.get(id).cloned()
    }

    pub async fn list(&self) -> Vec<Sbom> {
        self.sboms.lock().await.values().cloned().collect()
    }
}

impl Default for SbomManager {
    fn default() -> Self {
        Self::new()
    }
}

use serde_json::json;

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn indicator_ingest_and_match() {
        let mgr = ThreatIntelManager::new();
        mgr.ingest(ThreatIndicator {
            id: String::new(),
            ioc_type: "ip".into(),
            value: "10.0.0.1".into(),
            threat_type: "c2".into(),
            severity: "critical".into(),
            confidence: 0.9,
            source: "cti".into(),
            mitre_techniques: vec![],
            first_seen: String::new(),
            last_seen: String::new(),
            tags: vec![],
        })
        .await
        .unwrap();
        let matches = mgr
            .match_assets(vec![("10.0.0.1".into(), "host".into())])
            .await;
        assert_eq!(matches.len(), 1);
    }

    #[tokio::test]
    async fn sbom_vuln_count() {
        let mgr = SbomManager::new();
        let components = vec![
            SbomComponent {
                name: "a".into(),
                version: "1.0".into(),
                ecosystem: "npm".into(),
                license: Some("MIT".into()),
                purl: "pkg:npm/a@1.0".into(),
                vulnerabilities: vec![],
            },
            SbomComponent {
                name: "b".into(),
                version: "2.0".into(),
                ecosystem: "npm".into(),
                license: None,
                purl: "pkg:npm/b@2.0".into(),
                vulnerabilities: vec![ComponentVuln {
                    cve: "CVE-2024-1".into(),
                    severity: "high".into(),
                    fixed_version: Some("2.1".into()),
                    description: "RCE".into(),
                }],
            },
        ];
        let sbom = mgr.generate("proj", components).await.unwrap();
        assert_eq!(sbom.total_components, 2);
        assert_eq!(sbom.vulnerable_components, 1);
    }
}
