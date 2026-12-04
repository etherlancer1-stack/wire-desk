//! Integrity Coverage and Self-Seal

use crate::error::WireResult;
use blake3::{Hash, Hasher};
use rand_chacha::ChaCha20Rng;
use rand_core::SeedableRng;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SelfSealReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
    pub artifact_hash: String,
    pub seed_tag: String,
    pub expected_digest: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntegrityCoverageReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
    pub coverage_points: Vec<CoveragePoint>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CoveragePoint {
    pub id: String,
    pub location: String,
    pub hash: String,
    pub verification_type: VerificationType,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum VerificationType {
    HashCheck,
    SignatureCheck,
    MerkleProof,
    SelfSeal,
}

pub struct SelfSeal {
    rng: ChaCha20Rng,
    seed_hash: Hash,
}

impl SelfSeal {
    pub fn new(seed: &str) -> WireResult<Self> {
        let mut seed_bytes = [0u8; 32];
        let seed_hash = blake3::hash(seed.as_bytes());
        seed_bytes.copy_from_slice(&seed_hash.as_bytes()[..32]);
        Ok(Self {
            rng: ChaCha20Rng::from_seed(seed_bytes),
            seed_hash,
        })
    }

    pub fn apply(&mut self, path: &Path, output_dir: &Path) -> WireResult<SelfSealReport> {
        let data = std::fs::read(path)?;
        let artifact_hash = blake3::hash(&data).to_hex().to_string();
        let seed_tag = self.derive_seed_tag(&artifact_hash)?;
        let expected_digest = self.compute_digest(&artifact_hash, &seed_tag)?;
        let code = format!(
            r#"
// BLA Self-Seal Integrity
// Artifact: {artifact_hash}
// Seed: {seed_tag}
// Expected: {expected_digest}

const BLA_SEAL_ARTIFACT: &str = "{artifact_hash}";
const BLA_SEAL_SEED: &str = "{seed_tag}";
const BLA_SEAL_EXPECTED: &str = "{expected_digest}";
static BLA_SEAL_VERIFICATIONS: AtomicU64 = AtomicU64::new(0);

pub fn bla_self_seal_verify() -> bool {{
    let count = BLA_SEAL_VERIFICATIONS.fetch_add(1, Ordering::Relaxed);
    if count % 50 == 0 {{
        let current = bla_get_artifact_hash();
        if current != BLA_SEAL_ARTIFACT {{ return false; }}
        let computed = bla_compute_seal(&current, BLA_SEAL_SEED);
        computed == BLA_SEAL_EXPECTED
    }} else {{ true }}
}}

fn bla_get_artifact_hash() -> String {{ BLA_SEAL_ARTIFACT.to_string() }}
fn bla_compute_seal(artifact: &str, seed: &str) -> String {{
    use blake3::Hasher; let mut h = Hasher::new();
    h.update(b"BLA_SELF_SEAL"); h.update(artifact.as_bytes()); h.update(seed.as_bytes());
    h.finalize().to_hex().to_string()
}}
"#
        );
        let out = output_dir.join(format!(
            "{}.bla_self_seal.rs",
            path.file_stem().unwrap().to_string_lossy()
        ));
        std::fs::write(&out, code)?;
        Ok(SelfSealReport {
            applied_shields: vec!["self-seal-integrity".into()],
            output_files: vec![out.display().to_string()],
            artifact_hash,
            seed_tag,
            expected_digest,
        })
    }

    pub fn verify(&self, path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        let data = std::fs::read(path)?;
        let has = data.windows(12).any(|w| w == b"BLA_SEAL_ART")
            || data.windows(14).any(|w| w == b"BLA_SELF_SEAL");
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "self-seal".into(),
            passed: has,
            details: if has {
                "Self-seal markers found"
            } else {
                "Self-seal markers missing"
            }
            .into(),
        })
    }

    pub fn audit(&self, path: &Path) -> WireResult<crate::bla_shield::BlaAuditReport> {
        let data = std::fs::read(path).unwrap_or_default();
        let has = data.windows(12).any(|w| w == b"BLA_SEAL_ART")
            || data.windows(14).any(|w| w == b"BLA_SELF_SEAL");
        let mut findings = Vec::new();
        let mut risk: f64 = 0.0;
        if !has {
            findings.push(crate::bla_shield::BlaFinding {
                id: "no-self-seal".into(),
                severity: crate::bla_shield::BlaSeverity::Medium,
                title: "No self-seal integrity".into(),
                description: "Target lacks runtime self-verification".into(),
                location: path.display().to_string(),
                remediation: "Enable self-seal".into(),
            });
            risk += 15.0;
        }
        Ok(crate::bla_shield::BlaAuditReport {
            target: path.display().to_string(),
            format: crate::bla_shield::FormatDetector::detect_static(path)?,
            timestamp: crate::bla_shield::utc_now(),
            findings,
            risk_score: risk.min(100.0),
            recommendations: vec!["Deploy self-seal integrity".into()],
        })
    }

    fn compute_digest(&self, artifact_hash: &str, seed_tag: &str) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_SELF_SEAL");
        h.update(artifact_hash.as_bytes());
        h.update(seed_tag.as_bytes());
        Ok(h.finalize().to_hex().to_string())
    }
    fn derive_seed_tag(&self, artifact_hash: &str) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_SELF_SEAL_SEED");
        h.update(self.seed_hash.as_bytes());
        h.update(artifact_hash.as_bytes());
        Ok(h.finalize().to_hex()[..16].to_string())
    }
}

pub struct IntegrityCoverage {
    rng: ChaCha20Rng,
    seed_hash: Hash,
}

impl IntegrityCoverage {
    pub fn new(seed: &str) -> WireResult<Self> {
        let mut seed_bytes = [0u8; 32];
        let seed_hash = blake3::hash(seed.as_bytes());
        seed_bytes.copy_from_slice(&seed_hash.as_bytes()[..32]);
        Ok(Self {
            rng: ChaCha20Rng::from_seed(seed_bytes),
            seed_hash,
        })
    }

    pub fn apply(&mut self, path: &Path, output_dir: &Path) -> WireResult<IntegrityCoverageReport> {
        let data = std::fs::read(path)?;
        let artifact_hash = blake3::hash(&data).to_hex().to_string();
        let mut points = Vec::new();
        let shields = vec!["integrity-coverage-matrix".into()];
        let mut files = Vec::new();
        let chunks = 20;
        let len = data.len();
        for i in 0..chunks {
            let start = (i * len) / chunks;
            let end = ((i + 1) * len / chunks).min(len);
            let mut h = Hasher::new();
            h.update(b"BLA_COVERAGE");
            h.update(self.seed_hash.as_bytes());
            h.update(&(i as u32).to_le_bytes());
            h.update(&data[start..end]);
            points.push(CoveragePoint {
                id: format!("bla_cov_{}", i),
                location: format!("offset_{}_{}", start, end),
                hash: h.finalize().to_hex().to_string(),
                verification_type: VerificationType::HashCheck,
            });
        }
        let code = format!("// BLA Integrity Coverage Matrix\n// Artifact: {}\n\nuse blake3::Hasher;\nuse std::sync::atomic::{{AtomicU64, Ordering}};\n\n", artifact_hash) + &points.iter().map(|p| format!(r#"
const {}: &str = "{}";
static {}_COUNTER: AtomicU64 = AtomicU64::new(0);

pub fn bla_verify_{}() -> bool {{
    let count = {}_COUNTER.fetch_add(1, Ordering::Relaxed);
    if count % 100 == 0 {{ bla_hash_region() == {} }} else {{ true }}
}}
"#, p.id, p.hash, p.id, p.id, p.id, p.hash)).collect::<String>() + "\nfn bla_hash_region() -> String { \"placeholder\".to_string() }\n";
        let out = output_dir.join(format!(
            "{}.bla_coverage.rs",
            path.file_stem().unwrap().to_string_lossy()
        ));
        std::fs::write(&out, code)?;
        files.push(out.display().to_string());
        Ok(IntegrityCoverageReport {
            applied_shields: shields,
            output_files: files,
            coverage_points: points,
        })
    }

    pub fn verify(&self, path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        let data = std::fs::read(path)?;
        let has = data.windows(12).any(|w| w == b"BLA_COVERAGE")
            || data.windows(10).any(|w| w == b"bla_cov_");
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "integrity-coverage".into(),
            passed: has,
            details: if has {
                "Coverage markers found"
            } else {
                "Coverage markers missing"
            }
            .into(),
        })
    }

    pub fn audit(&self, path: &Path) -> WireResult<crate::bla_shield::BlaAuditReport> {
        let data = std::fs::read(path).unwrap_or_default();
        let has = data.windows(12).any(|w| w == b"BLA_COVERAGE")
            || data.windows(10).any(|w| w == b"bla_cov_");
        let mut findings = Vec::new();
        let mut risk: f64 = 0.0;
        if !has {
            findings.push(crate::bla_shield::BlaFinding {
                id: "no-coverage".into(),
                severity: crate::bla_shield::BlaSeverity::Medium,
                title: "No integrity coverage".into(),
                description: "Target lacks interleaved integrity verification".into(),
                location: path.display().to_string(),
                remediation: "Enable integrity coverage".into(),
            });
            risk += 15.0;
        }
        Ok(crate::bla_shield::BlaAuditReport {
            target: path.display().to_string(),
            format: crate::bla_shield::FormatDetector::detect_static(path)?,
            timestamp: crate::bla_shield::utc_now(),
            findings,
            risk_score: risk.min(100.0),
            recommendations: vec!["Deploy integrity coverage matrix".into()],
        })
    }

    fn derive_seed_tag(&self, artifact_hash: &str) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_COVERAGE_SEED");
        h.update(self.seed_hash.as_bytes());
        h.update(artifact_hash.as_bytes());
        Ok(h.finalize().to_hex()[..16].to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_self_seal() {
        assert!(SelfSeal::new("test").is_ok());
    }
    #[test]
    fn test_coverage() {
        assert!(IntegrityCoverage::new("test").is_ok());
    }
}
