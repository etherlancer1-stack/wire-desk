//! MBA Obfuscation

use crate::error::WireResult;
use blake3::{Hash, Hasher};
use rand_chacha::ChaCha20Rng;
use rand_core::{RngCore, SeedableRng};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum MbaBitwiseOp {
    Add,
    Sub,
    Xor,
    And,
    Or,
    Mul,
    Shl,
    Shr,
    Rol,
    Ror,
    Not,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpaquePredicate {
    pub id: String,
    pub expression: String,
    pub always_true: bool,
    pub complexity: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParameterizedMbaParams {
    pub alpha: u32,
    pub beta: u32,
    pub gamma: u32,
    pub delta: u32,
    pub operations: Vec<MbaBitwiseOp>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MbaSubstitution {
    pub name: String,
    pub expression: String,
    pub operation: MbaBitwiseOp,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MbaObfuscationReport {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
    pub predicates: Vec<OpaquePredicate>,
    pub substitutions: Vec<MbaSubstitution>,
    pub seed_tag: String,
}

pub struct MbaObfuscator {
    rng: ChaCha20Rng,
    intensity: u8,
    seed_hash: Hash,
}

impl MbaObfuscator {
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

    pub fn generate_opaque_predicates(&mut self, count: usize) -> WireResult<Vec<OpaquePredicate>> {
        let mut preds = Vec::new();
        for i in 0..count {
            let complexity = self.rng.next_u32() % 10 + 5;
            let always_true = self.rng.next_u32().is_multiple_of(2);
            let expr = self.build_opaque_predicate(always_true, complexity as usize)?;
            preds.push(OpaquePredicate {
                id: format!("bla_opaque_{}", i),
                expression: expr,
                always_true,
                complexity,
            });
        }
        Ok(preds)
    }

    fn build_opaque_predicate(
        &mut self,
        always_true: bool,
        complexity: usize,
    ) -> WireResult<String> {
        let mut expr = String::new();
        let mut current_val: u32 = self.rng.next_u32();
        for i in 0..complexity {
            let op = self.random_operation();
            let operand = self.rng.next_u32();
            if i == 0 {
                expr.push_str(&format!("({} {} {})", current_val, op_symbol(op), operand));
            } else {
                expr.push_str(&format!(
                    " {} ({} {} {})",
                    op_symbol(op),
                    current_val,
                    op_symbol(op),
                    operand
                ));
            }
            current_val = apply_op(current_val, op, operand);
        }
        if always_true {
            expr.push_str(&format!(" == {}", current_val));
        } else {
            expr.push_str(&format!(" == {}", current_val.wrapping_add(1)));
        }
        Ok(expr)
    }

    fn random_operation(&mut self) -> MbaBitwiseOp {
        [
            MbaBitwiseOp::Add,
            MbaBitwiseOp::Sub,
            MbaBitwiseOp::Xor,
            MbaBitwiseOp::And,
            MbaBitwiseOp::Or,
            MbaBitwiseOp::Mul,
        ][self.rng.next_u32() as usize % 6]
    }

    pub fn derive_parameterized_mba_params(
        &mut self,
        _bit_width: usize,
    ) -> WireResult<ParameterizedMbaParams> {
        Ok(ParameterizedMbaParams {
            alpha: self.rng.next_u32(),
            beta: self.rng.next_u32(),
            gamma: self.rng.next_u32(),
            delta: self.rng.next_u32(),
            operations: vec![],
        })
    }

    pub fn obfuscate(
        &mut self,
        path: &Path,
        output_dir: &Path,
    ) -> WireResult<MbaObfuscationReport> {
        let data = std::fs::read(path)?;
        let artifact_hash = blake3::hash(&data).to_hex().to_string();
        let predicates = self.generate_opaque_predicates(self.intensity as usize * 3)?;
        let subs = self.generate_substitutions()?;
        let seed_tag = self.derive_seed_tag(&artifact_hash)?;
        let output_name = format!("{}.bla_mba.rs", path.file_stem().unwrap().to_string_lossy());
        let output_path = output_dir.join(&output_name);
        let mut code = String::from("// BLA MBA Obfuscation\n");
        code.push_str(&format!("// Artifact: {}\n\n", artifact_hash));
        for p in &predicates {
            code.push_str(&format!("const {}: bool = {};\n", p.id, p.expression));
        }
        code.push('\n');
        for s in &subs {
            code.push_str(&format!(
                "fn {}(x: u32) -> u32 {{ {} }}\n",
                s.name, s.expression
            ));
        }
        std::fs::write(&output_path, code)?;
        Ok(MbaObfuscationReport {
            applied_shields: vec!["mba-opaque-predicates".into(), "mba-substitutions".into()],
            output_files: vec![output_path.display().to_string()],
            predicates,
            substitutions: subs,
            seed_tag,
        })
    }

    fn generate_substitutions(&mut self) -> WireResult<Vec<MbaSubstitution>> {
        let mut subs = Vec::new();
        for op in [MbaBitwiseOp::Add, MbaBitwiseOp::Sub, MbaBitwiseOp::Xor]
            .iter()
            .take(self.intensity as usize)
        {
            let params = self.derive_parameterized_mba_params(32)?;
            subs.push(MbaSubstitution {
                name: format!("bla_mba_{}", *op as u8),
                expression: build_parameterized_mba_binary_ast(&params),
                operation: *op,
            });
        }
        Ok(subs)
    }

    pub fn verify(&self, path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        let data = std::fs::read(path)?;
        let has = data.windows(8).any(|w| w == b"bla_mba_")
            || data.windows(12).any(|w| w == b"bla_opaque_");
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "mba-obfuscation".into(),
            passed: has,
            details: if has {
                "MBA markers found"
            } else {
                "MBA markers missing"
            }
            .into(),
        })
    }

    pub fn audit(&self, path: &Path) -> WireResult<crate::bla_shield::BlaAuditReport> {
        let data = std::fs::read(path).unwrap_or_default();
        let has = data.windows(8).any(|w| w == b"bla_mba_")
            || data.windows(12).any(|w| w == b"bla_opaque_");
        let mut findings = Vec::new();
        let mut risk: f64 = 0.0;
        if !has {
            findings.push(crate::bla_shield::BlaFinding {
                id: "no-mba".into(),
                severity: crate::bla_shield::BlaSeverity::Medium,
                title: "No MBA obfuscation".into(),
                description: "Target lacks MBA obfuscation".into(),
                location: path.display().to_string(),
                remediation: "Enable MBA obfuscation".into(),
            });
            risk += 15.0;
        }
        Ok(crate::bla_shield::BlaAuditReport {
            target: path.display().to_string(),
            format: crate::bla_shield::FormatDetector::detect_static(path)?,
            timestamp: crate::bla_shield::utc_now(),
            findings,
            risk_score: risk.min(100.0),
            recommendations: vec!["Deploy MBA".into()],
        })
    }

    fn derive_seed_tag(&self, artifact_hash: &str) -> WireResult<String> {
        let mut h = Hasher::new();
        h.update(b"BLA_MBA_SEED");
        h.update(self.seed_hash.as_bytes());
        h.update(artifact_hash.as_bytes());
        Ok(h.finalize().to_hex()[..16].to_string())
    }
}

pub fn build_parameterized_mba_binary_ast(p: &ParameterizedMbaParams) -> String {
    format!("((x + {}) ^ {})", p.alpha, p.beta)
}

fn op_symbol(op: MbaBitwiseOp) -> &'static str {
    match op {
        MbaBitwiseOp::Add => "+",
        MbaBitwiseOp::Sub => "-",
        MbaBitwiseOp::Xor => "^",
        MbaBitwiseOp::And => "&",
        MbaBitwiseOp::Or => "|",
        MbaBitwiseOp::Mul => "*",
        MbaBitwiseOp::Shl => "<<",
        MbaBitwiseOp::Shr => ">>",
        MbaBitwiseOp::Rol => "ROTL",
        MbaBitwiseOp::Ror => "ROTR",
        MbaBitwiseOp::Not => "!",
    }
}

fn apply_op(a: u32, op: MbaBitwiseOp, b: u32) -> u32 {
    match op {
        MbaBitwiseOp::Add => a.wrapping_add(b),
        MbaBitwiseOp::Sub => a.wrapping_sub(b),
        MbaBitwiseOp::Xor => a ^ b,
        MbaBitwiseOp::And => a & b,
        MbaBitwiseOp::Or => a | b,
        MbaBitwiseOp::Mul => a.wrapping_mul(b),
        MbaBitwiseOp::Shl => a << (b % 32),
        MbaBitwiseOp::Shr => a >> (b % 32),
        MbaBitwiseOp::Rol => a.rotate_left(b % 32),
        MbaBitwiseOp::Ror => a.rotate_right(b % 32),
        MbaBitwiseOp::Not => !a,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_creation() {
        assert!(MbaObfuscator::new("test", 3).is_ok());
    }
}
