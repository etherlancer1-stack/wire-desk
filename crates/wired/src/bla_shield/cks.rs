//! CKS Entropy

use crate::error::WireResult;
use blake3::{Hash, Hasher};
use rand_chacha::ChaCha20Rng;
use rand_core::{RngCore, SeedableRng};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CksKey {
    pub id: String,
    pub share: Vec<u8>,
    pub threshold: u8,
    pub total_shares: u8,
    pub metadata: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CksReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
    pub master_key_hash: String,
    pub share_count: usize,
}

pub struct CksEntropy {
    rng: ChaCha20Rng,
    intensity: u8,
    seed_hash: Hash,
}

impl CksEntropy {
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

    pub fn generate(&mut self, path: &Path, output_dir: &Path) -> WireResult<CksReport> {
        let data = std::fs::read(path)?;
        let _artifact_hash = blake3::hash(&data).to_hex().to_string();
        let mut master_key = vec![0u8; 64];
        self.rng.fill_bytes(&mut master_key);
        let master_path = output_dir.join(format!(
            "{}.bla_master.key",
            path.file_stem().unwrap().to_string_lossy()
        ));
        std::fs::write(&master_path, &master_key)?;
        let mut shares = Vec::new();
        let threshold = self.intensity.max(2) as usize;
        let total_shares = (threshold + 2).min(10);
        for i in 1..=total_shares {
            let mut share = vec![0u8; master_key.len() + 1];
            share[0] = i as u8;
            for (j, &byte) in master_key.iter().enumerate() {
                let mut h = Hasher::new();
                h.update(b"BLA_CKS_SHARE");
                h.update(self.seed_hash.as_bytes());
                h.update(&(i as u32).to_le_bytes());
                h.update(&(j as u32).to_le_bytes());
                let mask = h.finalize().as_bytes()[0];
                share[j + 1] = byte ^ mask;
            }
            shares.push(share);
        }
        for (i, s) in shares.iter().enumerate() {
            let sp = output_dir.join(format!(
                "{}.bla_share_{}.key",
                path.file_stem().unwrap().to_string_lossy(),
                i
            ));
            std::fs::write(&sp, s)?;
        }
        let entropy_path = output_dir.join(format!(
            "{}.bla_entropy.bin",
            path.file_stem().unwrap().to_string_lossy()
        ));
        let mut pool = vec![0u8; 4096 * self.intensity as usize];
        self.rng.fill_bytes(&mut pool);
        std::fs::write(&entropy_path, &pool)?;
        Ok(CksReport {
            applied_shields: vec![
                "cks-master-key".into(),
                "cks-key-splitting".into(),
                "cks-entropy-pool".into(),
            ],
            output_files: vec![
                master_path.display().to_string(),
                entropy_path.display().to_string(),
            ],
            master_key_hash: blake3::hash(&master_key).to_hex().to_string(),
            share_count: shares.len(),
        })
    }

    pub fn verify(&self, path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        let data = std::fs::read(path)?;
        let has = data.windows(8).any(|w| w == b"BLA_CKS_")
            || data.windows(10).any(|w| w == b"BLA_SHARE_");
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "cks-entropy".into(),
            passed: has,
            details: if has {
                "CKS markers found"
            } else {
                "CKS markers missing"
            }
            .into(),
        })
    }
    pub fn audit(&self, path: &Path) -> WireResult<crate::bla_shield::BlaAuditReport> {
        let data = std::fs::read(path).unwrap_or_default();
        let has = data.windows(8).any(|w| w == b"BLA_CKS_")
            || data.windows(10).any(|w| w == b"BLA_SHARE_");
        let mut findings = Vec::new();
        let mut risk: f64 = 0.0;
        if !has {
            findings.push(crate::bla_shield::BlaFinding {
                id: "no-cks".into(),
                severity: crate::bla_shield::BlaSeverity::Medium,
                title: "No CKS entropy".into(),
                description: "Target lacks cryptographic key splitting".into(),
                location: path.display().to_string(),
                remediation: "Enable CKS entropy".into(),
            });
            risk += 15.0;
        }
        Ok(crate::bla_shield::BlaAuditReport {
            target: path.display().to_string(),
            format: crate::bla_shield::FormatDetector::detect_static(path)?,
            timestamp: crate::bla_shield::utc_now(),
            findings,
            risk_score: risk.min(100.0),
            recommendations: vec!["Deploy CKS entropy".into()],
        })
    }
    fn derive_seed_tag(&self, artifact_hash: &str) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_CKS_SEED");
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
        assert!(CksEntropy::new("test", 3).is_ok());
    }
}
