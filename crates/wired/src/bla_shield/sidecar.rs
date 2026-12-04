//! Sidecar Entanglement

use crate::error::WireResult;
use blake3::{Hash, Hasher};
use rand_chacha::ChaCha20Rng;
use rand_core::SeedableRng;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SidecarBindingMode {
    WasmCustomSection,
    PythonRuntimeHook,
    JsSidecar,
    SqliteTrigger,
    NativeConstructor,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidecarBinding {
    pub artifact_path: String,
    pub artifact_hash: String,
    pub sidecar_path: String,
    pub sidecar_hash: String,
    pub binding_mode: SidecarBindingMode,
    pub seed_tag: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidecarPlan {
    pub artifact_hash: String,
    pub bindings: Vec<SidecarBinding>,
    pub seed_tag: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidecarEntanglementReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
    pub plan: SidecarPlan,
}

pub struct SidecarEntangler {
    rng: ChaCha20Rng,
    intensity: u8,
    seed_hash: Hash,
}

impl SidecarEntangler {
    pub fn new(seed: &str, intensity: u8) -> WireResult<Self> {
        let mut seed_bytes = [0u8; 32];
        let seed_hash = blake3::hash(seed.as_bytes());
        seed_bytes.copy_from_slice(&seed_hash.as_bytes()[..32]);
        Ok(Self {
            rng: ChaCha20Rng::from_seed(seed_bytes),
            intensity,
            seed_hash,
        })
    }

    pub fn entangle(
        &mut self,
        path: &Path,
        output_dir: &Path,
    ) -> WireResult<SidecarEntanglementReport> {
        let data = std::fs::read(path)?;
        let artifact_hash = blake3::hash(&data).to_hex().to_string();
        let formats = self.detect_target_formats(path)?;
        let mut bindings = Vec::new();
        for format in formats {
            if let Some(b) = self.create_binding(&artifact_hash, format, output_dir)? {
                bindings.push(b);
            }
        }
        let seed_tag = self.derive_seed_tag(&artifact_hash)?;
        let created_at = crate::bla_shield::utc_now();
        let plan = SidecarPlan {
            artifact_hash: artifact_hash.clone(),
            bindings: bindings.clone(),
            seed_tag: seed_tag.clone(),
            created_at: created_at.clone(),
        };
        let plan_path = output_dir.join(format!(
            "{}.bla_sidecar_plan.json",
            path.file_stem().unwrap().to_string_lossy()
        ));
        std::fs::write(&plan_path, serde_json::to_string_pretty(&plan)?)?;
        Ok(SidecarEntanglementReport {
            applied_shields: vec!["sidecar-entanglement".into()],
            output_files: vec![plan_path.display().to_string()],
            plan,
        })
    }

    fn detect_target_formats(&self, path: &Path) -> WireResult<Vec<SidecarBindingMode>> {
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        let mut fmts = Vec::new();
        match ext {
            "wasm" => fmts.push(SidecarBindingMode::WasmCustomSection),
            "py" => fmts.push(SidecarBindingMode::PythonRuntimeHook),
            "js" | "ts" => fmts.push(SidecarBindingMode::JsSidecar),
            "db" | "sqlite" | "sqlite3" => fmts.push(SidecarBindingMode::SqliteTrigger),
            _ => fmts.push(SidecarBindingMode::NativeConstructor),
        }
        Ok(fmts)
    }

    fn create_binding(
        &mut self,
        artifact_hash: &str,
        mode: SidecarBindingMode,
        _output_dir: &Path,
    ) -> WireResult<Option<SidecarBinding>> {
        let sidecar_hash = self.compute_sidecar_hash(artifact_hash, &mode)?;
        let seed_tag = self.derive_seed_tag(artifact_hash)?;
        Ok(Some(SidecarBinding {
            artifact_path: "".into(),
            artifact_hash: artifact_hash.into(),
            sidecar_path: "".into(),
            sidecar_hash,
            binding_mode: mode,
            seed_tag,
        }))
    }

    fn compute_sidecar_hash(
        &self,
        artifact_hash: &str,
        mode: &SidecarBindingMode,
    ) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_SIDECAR");
        h.update(self.seed_hash.as_bytes());
        h.update(artifact_hash.as_bytes());
        h.update(format!("{:?}", mode).as_bytes());
        Ok(h.finalize().to_hex().to_string())
    }

    pub fn verify(&self, path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        let data = std::fs::read(path)?;
        let has = data.windows(12).any(|w| w == b"BLA_SIDECAR_")
            || data.windows(14).any(|w| w == b"BLA_ENTANGLE_");
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "sidecar-entanglement".into(),
            passed: has,
            details: if has {
                "Sidecar markers found"
            } else {
                "Sidecar markers missing"
            }
            .into(),
        })
    }

    pub fn audit(&self, path: &Path) -> WireResult<crate::bla_shield::BlaAuditReport> {
        let data = std::fs::read(path).unwrap_or_default();
        let has = data.windows(12).any(|w| w == b"BLA_SIDECAR_")
            || data.windows(14).any(|w| w == b"BLA_ENTANGLE_");
        let mut findings = Vec::new();
        let mut risk: f64 = 0.0;
        if !has {
            findings.push(crate::bla_shield::BlaFinding {
                id: "no-sidecar".into(),
                severity: crate::bla_shield::BlaSeverity::Medium,
                title: "No sidecar entanglement".into(),
                description: "Target lacks cross-artifact integrity binding".into(),
                location: path.display().to_string(),
                remediation: "Enable sidecar entanglement".into(),
            });
            risk += 15.0;
        }
        Ok(crate::bla_shield::BlaAuditReport {
            target: path.display().to_string(),
            format: crate::bla_shield::FormatDetector::detect_static(path)?,
            timestamp: crate::bla_shield::utc_now(),
            findings,
            risk_score: risk.min(100.0),
            recommendations: vec!["Deploy sidecar entanglement".into()],
        })
    }

    fn derive_seed_tag(&self, artifact_hash: &str) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_SIDECAR_SEED");
        h.update(self.seed_hash.as_bytes());
        h.update(artifact_hash.as_bytes());
        Ok(h.finalize().to_hex()[..16].to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_creation() {
        assert!(SidecarEntangler::new("test", 3).is_ok());
    }
}
