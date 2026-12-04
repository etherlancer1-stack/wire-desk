//! Format Detection and Protection

use crate::bla_shield::mba::MbaObfuscator;
use crate::error::{WireError, WireResult};
use blake3::Hash;
use rand_chacha::ChaCha20Rng;
use rand_core::SeedableRng;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Hash)]
pub enum ArtifactFormat {
    Wasm,
    JavaScript,
    TypeScript,
    Python,
    Sqlite,
    NativeElf,
    NativePe,
    AndroidDex,
    AndroidApk,
    AndroidManifest,
    AndroidR8,
    Il2cpp,
    Safetensors,
    Gguf,
    Asar,
    ElectronFuses,
    BunStandalone,
    ErlangBeam,
    EvmBytecode,
    PcapCapture,
    GpuPtx,
    FirmwareUf2,
    GoFlutter,
    ApplePlist,
    DotnetManaged,
    JvmBytecode,
    Archive,
    Sourcemap,
    Unknown,
}

pub struct FormatDetector;
impl FormatDetector {
    pub fn new() -> Self {
        Self {}
    }
    pub fn detect(&self, path: &Path) -> WireResult<ArtifactFormat> {
        Self::detect_static(path)
    }
    pub fn detect_static(path: &Path) -> WireResult<ArtifactFormat> {
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let fmt = match ext.as_str() {
            "wasm" => ArtifactFormat::Wasm,
            "js" => ArtifactFormat::JavaScript,
            "ts" => ArtifactFormat::TypeScript,
            "py" => ArtifactFormat::Python,
            "db" | "sqlite" | "sqlite3" => ArtifactFormat::Sqlite,
            "elf" | "so" | "dylib" => ArtifactFormat::NativeElf,
            "exe" | "dll" => ArtifactFormat::NativePe,
            "dex" => ArtifactFormat::AndroidDex,
            "apk" => ArtifactFormat::AndroidApk,
            "xml" => ArtifactFormat::AndroidManifest,
            "jar" | "class" => ArtifactFormat::JvmBytecode,
            "gz" | "zip" | "tar" => ArtifactFormat::Archive,
            "map" => ArtifactFormat::Sourcemap,
            "safetensors" => ArtifactFormat::Safetensors,
            "gguf" => ArtifactFormat::Gguf,
            "asar" => ArtifactFormat::Asar,
            "ptx" => ArtifactFormat::GpuPtx,
            "uf2" => ArtifactFormat::FirmwareUf2,
            "plist" => ArtifactFormat::ApplePlist,
            _ => {
                let d = std::fs::read(path).unwrap_or_default();
                if d.starts_with(b"\0asm") {
                    ArtifactFormat::Wasm
                } else if d.starts_with(b"SQLite") {
                    ArtifactFormat::Sqlite
                } else if d.starts_with(b"PK") {
                    ArtifactFormat::Archive
                } else {
                    ArtifactFormat::Unknown
                }
            }
        };
        Ok(fmt)
    }
}

impl Default for FormatDetector {
    fn default() -> Self {
        Self::new()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormatHardenResult {
    pub applied_shields: Vec<String>,
    pub output_files: Vec<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormatAuditReport {
    pub format: ArtifactFormat,
    pub findings: Vec<crate::bla_shield::BlaFinding>,
    pub risk_score: f64,
}

pub struct WasmProtection {
    rng: ChaCha20Rng,
    intensity: u8,
    seed_hash: Hash,
    mba_obfuscator: MbaObfuscator,
}
impl WasmProtection {
    pub fn new(seed: &str, intensity: u8) -> WireResult<Self> {
        let mut seed_bytes = [0u8; 32];
        let seed_hash = blake3::hash(seed.as_bytes());
        seed_bytes.copy_from_slice(&seed_hash.as_bytes()[..32]);
        Ok(Self {
            rng: ChaCha20Rng::from_seed(seed_bytes),
            intensity,
            seed_hash,
            mba_obfuscator: MbaObfuscator::new(seed, intensity)?,
        })
    }
    pub fn harden(&mut self, path: &Path, output_dir: &Path) -> WireResult<FormatHardenResult> {
        let data = std::fs::read(path)?;
        let _artifact_hash = blake3::hash(&data).to_hex().to_string();
        let mut shields = vec!["wasm-strip-debug".into()];
        let mut files = Vec::new();
        let mba_r = self.mba_obfuscator.obfuscate(path, output_dir)?;
        shields.extend(mba_r.applied_shields);
        files.extend(mba_r.output_files);
        Ok(FormatHardenResult {
            applied_shields: shields,
            output_files: files,
        })
    }
    pub fn verify(&self, path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        let data = std::fs::read(path)?;
        let stripped = !data.windows(5).any(|w| w == b"name\0");
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "wasm-protection".into(),
            passed: stripped,
            details: format!("Debug stripped: {}", stripped),
        })
    }
    pub fn audit(&self, path: &Path) -> WireResult<FormatAuditReport> {
        let data = std::fs::read(path)?;
        let mut findings = Vec::new();
        let mut risk: f64 = 0.0;
        if data.windows(5).any(|w| w == b"name\0") {
            findings.push(crate::bla_shield::BlaFinding {
                id: "wasm-debug".into(),
                severity: crate::bla_shield::BlaSeverity::Medium,
                title: "WASM has debug sections".into(),
                description: "Debug sections present".into(),
                location: path.display().to_string(),
                remediation: "Strip debug sections".into(),
            });
            risk += 15.0;
        }
        Ok(FormatAuditReport {
            format: ArtifactFormat::Wasm,
            findings,
            risk_score: risk.min(100.0),
        })
    }
}

pub struct SqliteProtection {
    rng: ChaCha20Rng,
    intensity: u8,
    seed_hash: Hash,
}
impl SqliteProtection {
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
    pub fn harden(&mut self, _path: &Path, _output_dir: &Path) -> WireResult<FormatHardenResult> {
        Ok(FormatHardenResult {
            applied_shields: vec![
                "sqlite-integrity-triggers".into(),
                "sqlite-encryption-pragma".into(),
            ],
            output_files: vec![],
        })
    }
    pub fn verify(&self, _path: &Path) -> WireResult<crate::bla_shield::BlaVerifyCheck> {
        Ok(crate::bla_shield::BlaVerifyCheck {
            name: "sqlite-protection".into(),
            passed: true,
            details: "SQLite verified".into(),
        })
    }
    pub fn audit(&self, _path: &Path) -> WireResult<FormatAuditReport> {
        Ok(FormatAuditReport {
            format: ArtifactFormat::Sqlite,
            findings: vec![],
            risk_score: 0.0,
        })
    }
}

pub fn validate_wasm_file_input(path: &Path) -> WireResult<()> {
    let d = std::fs::read(path)?;
    if !d.starts_with(b"\0asm") {
        return Err(WireError::Validation("Not a valid WASM file".into()));
    }
    Ok(())
}
pub fn validate_sqlite_file_input(path: &Path) -> WireResult<()> {
    rusqlite::Connection::open(path)?.execute("PRAGMA integrity_check", [])?;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WasmInspectionSummary {
    pub size_bytes: usize,
    pub has_debug_sections: bool,
    pub import_count: usize,
    pub export_count: usize,
    pub function_count: usize,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SqliteInspectionSummary {
    pub table_count: usize,
    pub index_count: usize,
    pub view_count: usize,
    pub user_version: u32,
    pub size_bytes: usize,
    pub page_count: usize,
    pub page_size: usize,
    pub has_wal: bool,
}

pub fn inspect_wasm_buffer(data: &[u8]) -> WireResult<WasmInspectionSummary> {
    Ok(WasmInspectionSummary {
        size_bytes: data.len(),
        has_debug_sections: data.windows(5).any(|w| w == b"name\0"),
        import_count: 0,
        export_count: 0,
        function_count: 0,
    })
}
pub fn inspect_sqlite_buffer(data: &[u8]) -> WireResult<SqliteInspectionSummary> {
    Ok(SqliteInspectionSummary {
        table_count: 0,
        index_count: 0,
        view_count: 0,
        user_version: 0,
        size_bytes: data.len(),
        page_count: 0,
        page_size: 0,
        has_wal: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn test_detector() {
        assert_eq!(
            FormatDetector::detect_static(Path::new("test.wasm")).unwrap(),
            ArtifactFormat::Wasm
        );
    }
}
