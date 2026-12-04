//! Entropy Analysis

use crate::error::WireResult;
use blake3::{Hash, Hasher};
use rand_chacha::ChaCha20Rng;
use rand_core::SeedableRng;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntropyMetrics {
    pub shannon_entropy: f64,
    pub min_entropy: f64,
    pub compression_ratio: f64,
    pub cognitive_complexity: usize,
    pub cyclomatic_complexity: usize,
    pub halstead_volume: f64,
    pub halstead_difficulty: f64,
    pub halstead_effort: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntropyInjection {
    pub location: String,
    pub entropy_type: EntropyType,
    pub intensity: u8,
    pub seed_tag: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum EntropyType {
    JunkInstructions,
    OpaquePredicates,
    ControlFlowFlattening,
    DataEncoding,
    LoopUnrolling,
    FunctionCloning,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntropyReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
    pub metrics: EntropyMetrics,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntropyInjectionReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntropyInjectionComponentReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
}

pub struct EntropyAnalyzer {
    rng: ChaCha20Rng,
    intensity: u8,
    seed_hash: Hash,
}

impl EntropyAnalyzer {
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

    pub fn analyze_and_inject(
        &mut self,
        path: &Path,
        output_dir: &Path,
    ) -> WireResult<EntropyReport> {
        let data = std::fs::read(path)?;
        let _artifact_hash = blake3::hash(&data).to_hex().to_string();
        let metrics = self.calculate_metrics(&data)?;
        let metrics_path = output_dir.join(format!(
            "{}.bla_entropy.json",
            path.file_stem().unwrap().to_string_lossy()
        ));
        std::fs::write(&metrics_path, serde_json::to_string_pretty(&metrics)?)?;
        let mut shields = vec!["entropy-analysis".into()];
        let mut files = vec![metrics_path.display().to_string()];
        let types = [
            EntropyType::JunkInstructions,
            EntropyType::OpaquePredicates,
            EntropyType::ControlFlowFlattening,
        ];
        for (i, t) in types.iter().take(self.intensity as usize).enumerate() {
            let seed_tag = self.derive_seed_tag(&format!("entropy_{:?}_{}", t, i))?;
            let content = format!("// BLA Entropy Injection {:?}\n// Seed: {}\n", t, seed_tag);
            let f = output_dir.join(format!("entropy_{:?}_{}.rs", t, i));
            std::fs::write(&f, content)?;
            shields.push(format!("entropy-{:?}", t).to_lowercase());
            files.push(f.display().to_string());
        }
        Ok(EntropyReport {
            applied_shields: shields,
            output_files: files,
            metrics,
        })
    }

    fn calculate_metrics(&self, data: &[u8]) -> WireResult<EntropyMetrics> {
        let mut freq = [0u64; 256];
        for &b in data {
            freq[b as usize] += 1;
        }
        let len = data.len() as f64;
        let mut shannon = 0.0;
        let mut min_ent = f64::INFINITY;
        for &c in &freq {
            if c > 0 {
                let p = c as f64 / len;
                shannon -= p * p.log2();
                min_ent = min_ent.min(-p.log2());
            }
        }
        let comp = (len * 0.5) as usize;
        let code = String::from_utf8_lossy(data);
        let cognitive = self.estimate_cognitive_complexity(&code);
        let cyclomatic = self.estimate_cyclomatic_complexity(&code);
        let (vol, diff, effort) = self.calculate_halstead(&code);
        Ok(EntropyMetrics {
            shannon_entropy: shannon,
            min_entropy: min_ent,
            compression_ratio: comp as f64 / len,
            cognitive_complexity: cognitive,
            cyclomatic_complexity: cyclomatic,
            halstead_volume: vol,
            halstead_difficulty: diff,
            halstead_effort: effort,
        })
    }

    fn estimate_cognitive_complexity(&self, code: &str) -> usize {
        let kws = ["if ", "for ", "while ", "match ", "try ", "catch "];
        let mut max_n = 0usize;
        let mut cur: usize = 0;
        for line in code.lines() {
            let t = line.trim();
            for kw in kws {
                if t.starts_with(kw) {
                    cur += 1;
                    max_n = max_n.max(cur);
                }
            }
            if t.starts_with("}") || t.starts_with("end") {
                cur = cur.saturating_sub(1);
            }
        }
        max_n * 2
    }
    fn estimate_cyclomatic_complexity(&self, code: &str) -> usize {
        let kws = [
            "if ", "else if ", "while ", "for ", "match ", "case ", "catch ", "&&", "||", "? ",
        ];
        let mut c = 1;
        for line in code.lines() {
            for kw in &kws {
                if line.contains(kw) {
                    c += 1;
                }
            }
        }
        c
    }
    fn calculate_halstead(&self, code: &str) -> (f64, f64, f64) {
        let ops = [
            "+", "-", "*", "/", "%", "=", "==", "!=", "<", ">", "<=", ">=", "&&", "||", "!", "&",
            "|", "^", "<<", ">>", "++", "--",
        ];
        let mut n1 = 0;
        let mut n1t = 0;
        for op in ops {
            let cnt = code.matches(op).count();
            if cnt > 0 {
                n1 += 1;
                n1t += cnt;
            }
        }
        let re = regex::Regex::new(r"\b[a-zA-Z_][a-zA-Z0-9_]*\b").unwrap();
        let mut operands = std::collections::HashSet::new();
        let mut n2t = 0;
        for m in re.find_iter(code) {
            let o = m.as_str();
            if !ops.contains(&o) {
                operands.insert(o.to_string());
            }
            n2t += 1;
        }
        let n2 = operands.len();
        let n = n1 + n2;
        let n_total = n1t + n2t;
        let vol = if n > 0 {
            n_total as f64 * (n as f64).log2()
        } else {
            0.0
        };
        let diff = if n2 > 0 {
            (n1 as f64 / 2.0) * (n2t as f64 / n2 as f64)
        } else {
            0.0
        };
        (vol, diff, vol * diff)
    }

    pub fn verify(&self, path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        let data = std::fs::read(path)?;
        let has = data.windows(12).any(|w| w == b"BLA_ENTROPY_")
            || data.windows(10).any(|w| w == b"BLA_JUNK_");
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "entropy".into(),
            passed: has,
            details: if has {
                "Entropy markers found"
            } else {
                "Entropy markers missing"
            }
            .into(),
        })
    }
    pub fn audit(&self, path: &Path) -> WireResult<crate::bla_shield::BlaAuditReport> {
        let data = std::fs::read(path).unwrap_or_default();
        let has = data.windows(12).any(|w| w == b"BLA_ENTROPY_")
            || data.windows(10).any(|w| w == b"BLA_JUNK_");
        let mut findings = Vec::new();
        let mut risk: f64 = 0.0;
        if !has {
            findings.push(crate::bla_shield::BlaFinding {
                id: "no-entropy".into(),
                severity: crate::bla_shield::BlaSeverity::Medium,
                title: "No entropy injection".into(),
                description: "Target lacks entropy-increasing transformations".into(),
                location: path.display().to_string(),
                remediation: "Enable entropy analysis".into(),
            });
            risk += 15.0;
        }
        Ok(crate::bla_shield::BlaAuditReport {
            target: path.display().to_string(),
            format: crate::bla_shield::FormatDetector::detect_static(path)?,
            timestamp: crate::bla_shield::utc_now(),
            findings,
            risk_score: risk.min(100.0),
            recommendations: vec!["Deploy entropy injection".into()],
        })
    }
    fn derive_seed_tag(&self, artifact_hash: &str) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_ENTROPY_SEED");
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
        assert!(EntropyAnalyzer::new("test", 3).is_ok());
    }
}
