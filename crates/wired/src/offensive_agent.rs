//! Autonomous offensive security assessment agent (spec #104, #161).
//!
//! Takes a target, validates it against the workspace scope allowlist and
//! SSRF guards, selects Kali reconnaissance tools, runs them via explicit
//! arg arrays (never a shell), parses output into security findings, and
//! records everything in `security_scans` / `security_findings`.
//!
//! Runs tools sequentially to keep the RAM footprint low.

use crate::error::{WireError, WireResult};
use crate::kali::{KaliCatalog, KaliManager};
use crate::models::{new_id, utc_now, NewSecurityScan, SecurityFinding, SecurityScan};
use crate::repository::Repository;
use crate::security::{validate_target, ScopeAllowlist, TargetVerdict};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::process::{Command, Stdio};

/// Result of a single tool run.
#[derive(Debug, Clone)]
#[allow(dead_code)]
struct ToolRun {
    tool: String,
    args: Vec<String>,
    ok: bool,
    output: String,
    exit_code: Option<i32>,
}

/// The autonomous offensive agent.
pub struct OffensiveAgent {
    repo: Repository,
    kali: KaliManager,
    scope: ScopeAllowlist,
}

impl OffensiveAgent {
    pub fn new(repo: Repository, kali: KaliManager, scope: ScopeAllowlist) -> Self {
        Self { repo, kali, scope }
    }

    /// Run a full offensive assessment against `target`.
    ///
    /// Steps: scope/SSRF validation -> create scan record -> select tools ->
    /// run tools -> parse findings -> update scan record.
    pub fn run(
        &self,
        target: &str,
        scan_type: &str,
        workspace_id: &str,
        tenant_id: &str,
    ) -> WireResult<SecurityScan> {
        // 1. Scope + SSRF validation.
        match validate_target(target, &self.scope) {
            TargetVerdict::Allowed => {}
            TargetVerdict::OutOfScope => {
                return Err(WireError::ScopeViolation(format!(
                    "target {} is outside workspace scope allowlist",
                    target
                )));
            }
            TargetVerdict::BlockedSsrf => {
                return Err(WireError::ScopeViolation(format!(
                    "target {} is blocked by SSRF guard (private/localhost/metadata IP)",
                    target
                )));
            }
            TargetVerdict::InvalidTarget => {
                return Err(WireError::Validation(format!("invalid target: {}", target)));
            }
        }

        // 2. Create the scan record.
        let scan = self.repo.create_security_scan(
            tenant_id,
            &NewSecurityScan {
                target: target.to_string(),
                workspace_id: workspace_id.to_string(),
                scan_type: scan_type.to_string(),
            },
        )?;
        self.repo
            .update_security_scan_status(&scan.id, "running", 0, 0, 0)?;

        // 3. Sync the Kali catalog so we know which tools exist.
        let catalog = self.kali.load_catalog()?;
        self.kali.sync_catalog(&catalog)?;

        // 4. Select tools for this scan type.
        let selected = Self::select_tools(scan_type, &catalog);

        // 5. Run tools sequentially and collect findings.
        let mut findings: Vec<SecurityFinding> = Vec::new();
        for tool in &selected {
            let tool_run = self.run_single_tool(tool, target)?;
            for f in parse_output(&tool_run.tool, &tool_run.output) {
                findings.push(f);
            }
        }

        // 6. Persist findings.
        let mut critical = 0i64;
        let mut high = 0i64;
        for f in &findings {
            let finding = SecurityFinding {
                id: new_id(),
                scan_id: scan.id.clone(),
                tenant_id: tenant_id.to_string(),
                workspace_id: workspace_id.to_string(),
                fingerprint: fingerprint(workspace_id, &f.category, target, &f.title),
                category: f.category.clone(),
                severity: f.severity.clone(),
                title: f.title.clone(),
                description: f.description.clone(),
                evidence: f.evidence.clone(),
                remediation: f.remediation.clone(),
                status: "open".to_string(),
                created_at: utc_now(),
            };
            self.repo.create_security_finding(&finding)?;
            match f.severity.as_str() {
                "critical" => critical += 1,
                "high" => high += 1,
                _ => {}
            }
        }

        // 7. Mark scan complete.
        self.repo.update_security_scan_status(
            &scan.id,
            "completed",
            findings.len() as i64,
            critical,
            high,
        )?;
        Ok(scan)
    }

    /* ---------------------- tool selection ---------------------- */

    /// Map a scan type to the Kali tools that should be run.
    fn select_tools(scan_type: &str, catalog: &KaliCatalog) -> Vec<String> {
        let tools_by_category: HashMap<&str, Vec<&str>> = HashMap::from([
            ("passive_recon", vec!["whois", "dnsrecon"]),
            ("dns_tls_audit", vec!["dnsrecon", "nmap"]),
            ("ssrf_check", vec!["nmap"]),
            ("sast_repo", vec![]),
            ("dep_audit", vec![]),
        ]);
        let wanted = tools_by_category
            .get(scan_type)
            .cloned()
            .unwrap_or_default();
        let available: Vec<&str> = catalog
            .0
            .values()
            .flatten()
            .map(|t| t.name.as_str())
            .collect();
        wanted
            .into_iter()
            .filter(|name| available.contains(name))
            .map(|s| s.to_string())
            .collect()
    }

    /* ---------------------- tool execution ---------------------- */

    /// Run a single tool: verify it's available, then execute with explicit args.
    fn run_single_tool(&self, tool: &str, target: &str) -> WireResult<ToolRun> {
        let args = Self::tool_args(tool, target)?;

        // Verify the tool is available (pre-installed, binary in PATH).
        let available = self.kali.verify_tool(tool)?;
        if !available {
            return Ok(ToolRun {
                tool: tool.to_string(),
                args,
                ok: false,
                output: format!(
                    "Tool '{}' not available (not installed or not in PATH)",
                    tool
                ),
                exit_code: Some(127),
            });
        }

        let output = (|| -> WireResult<(Option<i32>, String)> {
            let child = Command::new(&args[0])
                .args(&args[1..])
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .map_err(|e| WireError::External(format!("spawn {}: {e}", tool)))?;
            let result = child
                .wait_with_output()
                .map_err(|e| WireError::External(format!("wait {}: {e}", tool)))?;
            let code = result.status.code();
            let combined = format!(
                "{}{}",
                String::from_utf8_lossy(&result.stdout),
                String::from_utf8_lossy(&result.stderr)
            );
            Ok((code, combined))
        })();

        match output {
            Ok((exit_code, combined)) => Ok(ToolRun {
                tool: tool.to_string(),
                args,
                ok: exit_code == Some(0),
                output: combined,
                exit_code,
            }),
            Err(e) => Ok(ToolRun {
                tool: tool.to_string(),
                args,
                ok: false,
                output: e.to_string(),
                exit_code: None,
            }),
        }
    }

    /// Build the explicit arg array for a tool against `target`.
    /// Never uses a shell — every argument is a separate vector element.
    fn tool_args(tool: &str, target: &str) -> WireResult<Vec<String>> {
        match tool {
            "whois" => Ok(vec!["whois".to_string(), target.to_string()]),
            "dnsrecon" => Ok(vec![
                "dnsrecon".to_string(),
                "-d".to_string(),
                target.to_string(),
            ]),
            "nmap" => Ok(vec![
                "nmap".to_string(),
                "-sV".to_string(),
                "-Pn".to_string(),
                target.to_string(),
            ]),
            other => Err(WireError::Validation(format!(
                "no arg mapping for tool: {other}"
            ))),
        }
    }
}

/* ---------------------------------------------------------------- */
/* Output parsing (free functions — no agent state needed)          */
/* ---------------------------------------------------------------- */

/// Parse raw tool output into zero or more security findings.
pub fn parse_output(tool: &str, output: &str) -> Vec<SecurityFinding> {
    match tool {
        "nmap" => parse_nmap(output),
        "whois" => parse_whois(output),
        "dnsrecon" => parse_dnsrecon(output),
        _ => Vec::new(),
    }
}

fn parse_nmap(output: &str) -> Vec<SecurityFinding> {
    let mut findings = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        if line.contains("/tcp") || line.contains("/udp") {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 3 {
                let port = parts[0];
                let state = parts[1];
                let service = parts.get(2).copied().unwrap_or("");
                if state == "open" {
                    findings.push(SecurityFinding {
                        id: String::new(), scan_id: String::new(),
                        tenant_id: String::new(), workspace_id: String::new(),
                        fingerprint: String::new(),
                        category: "nmap".to_string(),
                        severity: "medium".to_string(),
                        title: format!("Open port {port}"),
                        description: format!("Port {port} ({service}) is open on target"),
                        evidence: line.to_string(),
                        remediation: "Review whether this port/service should be exposed and apply firewall rules."
                            .to_string(),
                        status: "open".to_string(),
                        created_at: String::new(),
                    });
                }
            }
        }
    }
    findings
}

fn parse_whois(output: &str) -> Vec<SecurityFinding> {
    let mut findings = Vec::new();
    let mut registrar = String::new();
    let mut created = String::new();
    for line in output.lines() {
        let lower = line.to_ascii_lowercase();
        if lower.contains("registrar") {
            if let Some(val) = line.split(':').nth(1) {
                registrar = val.trim().to_string();
            }
        }
        if lower.contains("creation date") || lower.contains("created") {
            if let Some(val) = line.split(':').nth(1) {
                created = val.trim().to_string();
            }
        }
    }
    if !registrar.is_empty() || !created.is_empty() {
        findings.push(SecurityFinding {
            id: String::new(),
            scan_id: String::new(),
            tenant_id: String::new(),
            workspace_id: String::new(),
            fingerprint: String::new(),
            category: "whois".to_string(),
            severity: "info".to_string(),
            title: "WHOIS registration data".to_string(),
            description: format!("Registrar: {registrar}, Created: {created}"),
            evidence: output.lines().take(20).collect::<Vec<_>>().join("\n"),
            remediation: "Ensure WHOIS contact data is accurate and consider privacy protection."
                .to_string(),
            status: "open".to_string(),
            created_at: String::new(),
        });
    }
    findings
}

fn parse_dnsrecon(output: &str) -> Vec<SecurityFinding> {
    let mut findings = Vec::new();
    let mut hosts = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        if line.contains("  A  ") || line.contains("  CNAME  ") || line.contains("  MX  ") {
            hosts.push(line.to_string());
        }
    }
    if !hosts.is_empty() {
        findings.push(SecurityFinding {
            id: String::new(),
            scan_id: String::new(),
            tenant_id: String::new(),
            workspace_id: String::new(),
            fingerprint: String::new(),
            category: "dnsrecon".to_string(),
            severity: "low".to_string(),
            title: "DNS records discovered".to_string(),
            description: format!("{} DNS records enumerated", hosts.len()),
            evidence: hosts.join("\n"),
            remediation: "Review exposed DNS records and ensure they point to intended assets."
                .to_string(),
            status: "open".to_string(),
            created_at: String::new(),
        });
    }
    findings
}

/* ---------------------------------------------------------------- */
/* Fingerprinting (free function)                                   */
/* ---------------------------------------------------------------- */

/// Deterministic SHA-256 fingerprint for finding deduplication.
pub fn fingerprint(workspace_id: &str, category: &str, target: &str, title: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(workspace_id.as_bytes());
    hasher.update(b"|");
    hasher.update(category.as_bytes());
    hasher.update(b"|");
    hasher.update(target.as_bytes());
    hasher.update(b"|");
    hasher.update(title.as_bytes());
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kali::{CatalogTool, KaliCatalog};

    #[test]
    fn test_validate_target_in_scope() {
        let scope = ScopeAllowlist {
            domains: vec!["example.com".to_string()],
            wildcard_domains: vec![],
            cidrs: vec![],
            ips: vec![],
            paths: vec![],
            allow_private_ips: false,
        };
        assert_eq!(
            validate_target("example.com", &scope),
            TargetVerdict::Allowed
        );
        assert_eq!(
            validate_target("evil.com", &scope),
            TargetVerdict::OutOfScope
        );
    }

    #[test]
    fn test_validate_target_private_ip_blocked() {
        let scope = ScopeAllowlist {
            domains: vec![],
            wildcard_domains: vec![],
            cidrs: vec![],
            ips: vec!["10.0.0.1".to_string(), "127.0.0.1".to_string()],
            paths: vec![],
            allow_private_ips: false,
        };
        assert_eq!(
            validate_target("10.0.0.1", &scope),
            TargetVerdict::BlockedSsrf
        );
        assert_eq!(
            validate_target("127.0.0.1", &scope),
            TargetVerdict::BlockedSsrf
        );
    }

    #[test]
    fn test_fingerprint_deterministic() {
        let f1 = fingerprint("ws", "nmap", "example.com", "Open port 22/tcp");
        let f2 = fingerprint("ws", "nmap", "example.com", "Open port 22/tcp");
        assert_eq!(f1, f2);
        assert_ne!(
            fingerprint("ws", "nmap", "example.com", "Open port 22/tcp"),
            fingerprint("ws", "nmap", "example.com", "Open port 80/tcp")
        );
    }

    #[test]
    fn test_parse_nmap_open_port() {
        let output = "22/tcp open  ssh  OpenSSH 8.2p1\n80/tcp open  http  nginx\n";
        let findings = parse_nmap(output);
        assert_eq!(findings.len(), 2);
        assert_eq!(findings[0].title, "Open port 22/tcp");
        assert_eq!(findings[1].title, "Open port 80/tcp");
    }

    #[test]
    fn test_parse_whois() {
        let output = "Registrar: Example Registrar, Inc.\nCreation Date: 2020-01-15\n";
        let findings = parse_whois(output);
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].category, "whois");
        assert_eq!(findings[0].severity, "info");
    }

    #[test]
    fn test_parse_dnsrecon() {
        let output = "[*]  A  sub.example.com  1.2.3.4\n[*]  CNAME  www.example.com  example.com\n";
        let findings = parse_dnsrecon(output);
        assert_eq!(findings.len(), 1);
        assert_eq!(findings[0].category, "dnsrecon");
        assert_eq!(findings[0].severity, "low");
    }

    #[test]
    fn test_select_tools_filters_available() {
        let catalog = KaliCatalog(HashMap::from([(
            "information_gathering".to_string(),
            vec![
                CatalogTool {
                    name: "whois".to_string(),
                    command: "whois {target}".to_string(),
                    description: String::new(),
                },
                CatalogTool {
                    name: "nmap".to_string(),
                    command: "nmap {target}".to_string(),
                    description: String::new(),
                },
            ],
        )]));
        let selected = OffensiveAgent::select_tools("passive_recon", &catalog);
        // whois and dnsrecon are wanted; dnsrecon not in catalog, so only whois
        assert_eq!(selected, vec!["whois".to_string()]);
    }
}
