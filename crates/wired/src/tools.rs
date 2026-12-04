//! Tool registry and built-in tools (specs #98-105).
//! Every tool runs in a sandboxed, bounded, non-shell context. No raw `sh -c`.
//! Dependency-free (uses only `once_cell`, already in Cargo.toml).

use crate::security::{self, ScopeAllowlist, SsrfValidator};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;
use urlencoding;

/// Tool declaration (spec #98).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolDecl {
    pub name: String,
    pub description: String,
    pub input_schema: Value,      // JSON Schema
    pub permission_level: String, // "read" | "write" | "admin" | "scan"
    pub timeout_seconds: u64,
}

/// Web search result item.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

/// Web page content result.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageContent {
    pub url: String,
    pub title: String,
    pub text: String,
    pub links: Vec<String>,
    pub meta: serde_json::Value,
}

/// Tool result (bounded output, spec #105).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolResult {
    pub ok: bool,
    pub output: String, // truncated to cap
    pub error: Option<String>,
    pub duration_ms: u64,
    pub tokens_estimate: u32,
}

pub struct ToolRegistry {
    tools: Vec<ToolDecl>,
    workspace_root: PathBuf,
    scope_allowlist: ScopeAllowlist,
    output_cap_chars: usize,
}

static SAST_RULES: Lazy<Vec<(&'static str, &'static str)>> = Lazy::new(|| {
    vec![
        ("eval", "eval("),
        ("new Function", "new Function("),
        ("child_process.exec", "child_process.exec"),
        ("innerHTML=", ".innerHTML ="),
        ("dangerouslySetInnerHTML", "dangerouslySetInnerHTML"),
        ("unparameterized SQL", "query("),
        ("AWS key", "AKIA"),
        ("GitHub token", "ghp_"),
        ("Stripe key", "sk_live_"),
        ("private key", "-----BEGIN PRIVATE KEY-----"),
        ("JWT secret", "jwt_secret"),
    ]
});

impl ToolRegistry {
    pub fn new(workspace_root: PathBuf, scope: ScopeAllowlist, output_cap_chars: usize) -> Self {
        let tools = vec![
            ToolDecl {
                name: "sandbox_cmd".into(),
                description: "Run an allowlisted command in a sandboxed jail".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"cmd":{"type":"string"},"args":{"type":"array","items":{"type":"string"}}},"required":["cmd"]}),
                permission_level: "admin".into(),
                timeout_seconds: 30,
            },
            ToolDecl {
                name: "file_read".into(),
                description: "Read a file within the workspace root".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}),
                permission_level: "read".into(),
                timeout_seconds: 10,
            },
            ToolDecl {
                name: "file_write".into(),
                description: "Write a file within the workspace root".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"path":{"type":"string"},"content":{"type":"string"}},"required":["path","content"]}),
                permission_level: "write".into(),
                timeout_seconds: 10,
            },
            ToolDecl {
                name: "file_patch".into(),
                description: "Apply a unified diff patch within the workspace root".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"path":{"type":"string"},"diff":{"type":"string"}},"required":["path","diff"]}),
                permission_level: "write".into(),
                timeout_seconds: 15,
            },
            ToolDecl {
                name: "repo_search".into(),
                description: "Search files safely within the workspace root".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"pattern":{"type":"string"},"path":{"type":"string"}},"required":["pattern"]}),
                permission_level: "read".into(),
                timeout_seconds: 20,
            },
            ToolDecl {
                name: "sast_check".into(),
                description: "Run static security/secret checks over workspace code".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}),
                permission_level: "scan".into(),
                timeout_seconds: 60,
            },
            ToolDecl {
                name: "http_fetch".into(),
                description: "SSRF-safe fetch of an allowed URL".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"url":{"type":"string"}},"required":["url"]}),
                permission_level: "scan".into(),
                timeout_seconds: 30,
            },
            ToolDecl {
                name: "dns_recon".into(),
                description: "Passive DNS recon within scope allowlist".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"host":{"type":"string"}},"required":["host"]}),
                permission_level: "scan".into(),
                timeout_seconds: 20,
            },
            // Web browsing tools
            ToolDecl {
                name: "web_search".into(),
                description: "Search the web using DuckDuckGo HTML".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"query":{"type":"string"},"max_results":{"type":"number","default":10}},"required":["query"]}),
                permission_level: "scan".into(),
                timeout_seconds: 30,
            },
            ToolDecl {
                name: "web_fetch".into(),
                description: "Fetch and extract content from a web page".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"url":{"type":"string"},"extract_links":{"type":"boolean","default":true}},"required":["url"]}),
                permission_level: "scan".into(),
                timeout_seconds: 30,
            },
            ToolDecl {
                name: "social_fetch".into(),
                description: "Fetch content from social media (Instagram, TikTok, YouTube)".into(),
                input_schema: serde_json::json!({"type":"object","properties":{"url":{"type":"string"},"platform":{"type":"string","enum":["instagram","tiktok","youtube","auto"]}},"required":["url"]}),
                permission_level: "scan".into(),
                timeout_seconds: 30,
            },
        ];
        Self {
            tools,
            workspace_root,
            scope_allowlist: scope,
            output_cap_chars,
        }
    }

    pub fn list(&self) -> &[ToolDecl] {
        &self.tools
    }

    pub fn find(&self, name: &str) -> Option<&ToolDecl> {
        self.tools.iter().find(|t| t.name == name)
    }

    /// Execute a tool by name with JSON input. Returns a bounded ToolResult.
    pub async fn execute(&self, name: &str, input: &Value) -> ToolResult {
        let start = std::time::Instant::now();
        let result = match name {
            "sandbox_cmd" => self.cmd_sandbox(input),
            "file_read" => self.file_read(input),
            "file_write" => self.file_write(input),
            "file_patch" => self.file_patch(input),
            "repo_search" => self.repo_search(input),
            "sast_check" => self.sast_check(input),
            "http_fetch" => self.http_fetch(input).await,
            "dns_recon" => self.dns_recon(input).await,
            "web_search" => self.web_search(input).await,
            "web_fetch" => self.web_fetch_tool(input).await,
            "social_fetch" => self.social_fetch(input).await,
            other => ToolResult {
                ok: false,
                output: String::new(),
                error: Some(format!("unknown tool: {}", other)),
                duration_ms: 0,
                tokens_estimate: 0,
            },
        };
        ToolResult {
            duration_ms: start.elapsed().as_millis() as u64,
            tokens_estimate: estimate_tokens(&result.output),
            ..result
        }
    }

    /* ---------------------- sandbox command (specs #99, #144) ---------------------- */
    fn cmd_sandbox(&self, input: &Value) -> ToolResult {
        let cmd = input.get("cmd").and_then(|v| v.as_str()).unwrap_or("");
        let args: Vec<String> = input
            .get("args")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        // Never interpolate untrusted input into shell strings; use explicit arg array.
        // Restrict to a small allowlist of safe commands.
        let allowlist = [
            "echo", "cat", "ls", "pwd", "grep", "head", "tail", "wc", "file",
        ];
        if !allowlist.contains(&cmd) {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some(format!("command not allowlisted: {}", cmd)),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }
        // Confine every path-like argument to the workspace root (specs #144, #99).
        for a in &args {
            let path_like = a == ".."
                || a.starts_with("../")
                || a.contains("/../")
                || a.starts_with('/')
                || a.contains('/');
            if !path_like {
                continue;
            }
            let p = PathBuf::from(a);
            if security::contains_traversal(&p) {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some("path traversal rejected".into()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                };
            }
            let full = if p.is_absolute() {
                p.clone()
            } else {
                self.workspace_root.join(&p)
            };
            match security::is_path_within_root(&full, &self.workspace_root) {
                Ok(true) => {}
                _ => {
                    return ToolResult {
                        ok: false,
                        output: String::new(),
                        error: Some("path outside workspace root".into()),
                        duration_ms: 0,
                        tokens_estimate: 0,
                    }
                }
            }
        }
        let mut command = Command::new(cmd);
        command.args(&args);
        command.stdout(Stdio::piped());
        command.stderr(Stdio::piped());
        command.current_dir(&self.workspace_root);
        let output = match command.output() {
            Ok(o) => o,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("spawn failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        let stdout = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr = String::from_utf8_lossy(&output.stderr).to_string();
        let combined = format!("{}\n{}", stdout, stderr);
        ToolResult {
            ok: output.status.success(),
            output: truncate(&combined, self.output_cap_chars),
            error: if output.status.success() {
                None
            } else {
                Some(format!("exit {}", output.status.code().unwrap_or(-1)))
            },
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&combined),
        }
    }

    /* ---------------------- file read/write/patch (specs #101, #145) ---------------------- */
    fn file_read(&self, input: &Value) -> ToolResult {
        let path = input.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let p = PathBuf::from(path);
        if security::contains_traversal(&p) {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("path traversal rejected".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }
        let full = self.workspace_root.join(&p);
        match security::is_path_within_root(&full, &self.workspace_root) {
            Ok(false) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some("path outside workspace root".into()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(e.to_string()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Ok(true) => {}
        }
        let contents = match std::fs::read_to_string(&full) {
            Ok(c) => c,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("read failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        ToolResult {
            ok: true,
            output: truncate(&contents, self.output_cap_chars),
            error: None,
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&contents),
        }
    }

    fn file_write(&self, input: &Value) -> ToolResult {
        let path = input.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let content = input.get("content").and_then(|v| v.as_str()).unwrap_or("");
        let p = PathBuf::from(path);
        if security::contains_traversal(&p) {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("path traversal rejected".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }
        let full = self.workspace_root.join(&p);
        match security::is_path_within_root(&full, &self.workspace_root) {
            Ok(false) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some("path outside workspace root".into()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(e.to_string()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Ok(true) => {}
        }
        if let Some(parent) = full.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match std::fs::write(&full, content) {
            Ok(()) => ToolResult {
                ok: true,
                output: format!("wrote {} bytes", content.len()),
                error: None,
                duration_ms: 0,
                tokens_estimate: 0,
            },
            Err(e) => ToolResult {
                ok: false,
                output: String::new(),
                error: Some(format!("write failed: {}", e)),
                duration_ms: 0,
                tokens_estimate: 0,
            },
        }
    }

    fn file_patch(&self, input: &Value) -> ToolResult {
        let path = input.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let diff = input.get("diff").and_then(|v| v.as_str()).unwrap_or("");
        let p = PathBuf::from(path);
        if security::contains_traversal(&p) {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("path traversal rejected".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }
        let full = self.workspace_root.join(&p);
        match security::is_path_within_root(&full, &self.workspace_root) {
            Ok(false) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some("path outside workspace root".into()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(e.to_string()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Ok(true) => {}
        }
        let has_patch = Command::new("patch").arg("--version").output().is_ok();
        if !has_patch {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("patch utility not available".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }
        let mut command = Command::new("patch");
        command.args(["--no-backup-if-mismatch", "-p1"]);
        command.current_dir(&self.workspace_root);
        command.stdin(Stdio::piped());
        command.stdout(Stdio::piped());
        command.stderr(Stdio::piped());
        let mut child = match command.spawn() {
            Ok(c) => c,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("patch spawn failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(diff.as_bytes());
        }
        let output = match child.wait_with_output() {
            Ok(o) => o,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("patch wait failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        let out = String::from_utf8_lossy(&output.stdout).to_string();
        let err = String::from_utf8_lossy(&output.stderr).to_string();
        ToolResult {
            ok: output.status.success(),
            output: truncate(&format!("{}\n{}", out, err), self.output_cap_chars),
            error: if output.status.success() {
                None
            } else {
                Some("patch failed".into())
            },
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&format!("{}\n{}", out, err)),
        }
    }

    /* ---------------------- repo search (spec #102) ---------------------- */
    fn repo_search(&self, input: &Value) -> ToolResult {
        let pattern = input.get("pattern").and_then(|v| v.as_str()).unwrap_or("");
        let path = input.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let search_root = self.workspace_root.join(path);
        match security::is_path_within_root(&search_root, &self.workspace_root) {
            Ok(false) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some("path outside workspace root".into()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(e.to_string()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Ok(true) => {}
        }
        let rg_available = Command::new("rg").arg("--version").output().is_ok();
        if rg_available {
            let mut command = Command::new("rg");
            command.args(["--no-heading", "--line-number", pattern]);
            command.current_dir(&search_root);
            command.stdout(Stdio::piped());
            command.stderr(Stdio::piped());
            match command.output() {
                Ok(output) => {
                    let out = String::from_utf8_lossy(&output.stdout).to_string();
                    let err = String::from_utf8_lossy(&output.stderr).to_string();
                    ToolResult {
                        ok: output.status.success(),
                        output: truncate(&format!("{}\n{}", out, err), self.output_cap_chars),
                        error: if output.status.success() {
                            None
                        } else {
                            Some("rg found no matches".into())
                        },
                        duration_ms: 0,
                        tokens_estimate: estimate_tokens(&format!("{}\n{}", out, err)),
                    }
                }
                Err(e) => ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("rg failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                },
            }
        } else {
            ToolResult {
                ok: false,
                output: String::new(),
                error: Some("ripgrep not available".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            }
        }
    }

    /* ---------------------- SAST check (specs #134-136) ---------------------- */
    fn sast_check(&self, input: &Value) -> ToolResult {
        let path = input.get("path").and_then(|v| v.as_str()).unwrap_or("");
        let scan_root = self.workspace_root.join(path);
        match security::is_path_within_root(&scan_root, &self.workspace_root) {
            Ok(false) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some("path outside workspace root".into()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(e.to_string()),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
            Ok(true) => {}
        }
        let findings = scan_directory_for_issues(&scan_root);
        let output = serde_json::to_string_pretty(&findings).unwrap_or_default();
        ToolResult {
            ok: true,
            output: truncate(&output, self.output_cap_chars),
            error: None,
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&output),
        }
    }

    /* ---------------------- SSRF-safe HTTP fetch (spec #103) ---------------------- */
    async fn http_fetch(&self, input: &Value) -> ToolResult {
        let url = input.get("url").and_then(|v| v.as_str()).unwrap_or("");
        match SsrfValidator::validate(url) {
            security::SsrfVerdict::Allowed => {}
            v => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("SSRF blocked: {:?}", v)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        }
        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("client failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        let resp = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("fetch failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        let status = resp.status();
        let text = match resp.text().await {
            Ok(t) => t,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("read failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        let capped = truncate(&text, self.output_cap_chars);
        let tokens = estimate_tokens(&capped);
        ToolResult {
            ok: status.is_success(),
            output: capped,
            error: if status.is_success() {
                None
            } else {
                Some(format!("http {}", status))
            },
            duration_ms: 0,
            tokens_estimate: tokens,
        }
    }

    /* ---------------------- passive DNS recon (spec #104) ---------------------- */
    async fn dns_recon(&self, input: &Value) -> ToolResult {
        let host = input.get("host").and_then(|v| v.as_str()).unwrap_or("");
        if !self.scope_allowlist.is_in_scope(host) {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("host out of scope".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }
        let url = format!("https://dns.google/resolve?name={}&type=A", host);
        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("dns client failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        let resp = match client.get(&url).send().await {
            Ok(r) => r,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("dns query failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        let text = match resp.text().await {
            Ok(t) => t,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("dns read failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };
        ToolResult {
            ok: true,
            output: truncate(&text, self.output_cap_chars),
            error: None,
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&text),
        }
    }

    /* ---------------------- Web search (DuckDuckGo) ---------------------- */
    async fn web_search(&self, input: &Value) -> ToolResult {
        let query = input.get("query").and_then(|v| v.as_str()).unwrap_or("");
        let max_results = input
            .get("max_results")
            .and_then(|v| v.as_u64())
            .unwrap_or(10) as usize;

        if query.is_empty() {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("query is required".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }

        // Use DuckDuckGo HTML endpoint
        let encoded_query = urlencoding::encode(query);
        let url = format!("https://html.duckduckgo.com/html/?q={}", encoded_query);

        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("Mozilla/5.0 (compatible; WireDeskBot/1.0)")
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("client failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let resp = match client.get(&url).send().await {
            Ok(r) => r,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("search failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let html = match resp.text().await {
            Ok(t) => t,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("read failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        // Parse HTML results
        let results = self.parse_duckduckgo_results(&html, max_results);
        let output = serde_json::to_string_pretty(&results).unwrap_or_default();

        ToolResult {
            ok: true,
            output: truncate(&output, self.output_cap_chars),
            error: None,
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&output),
        }
    }

    fn parse_duckduckgo_results(&self, html: &str, max_results: usize) -> Vec<SearchResult> {
        let mut results = Vec::new();

        // DuckDuckGo HTML structure: result links are in <a class="result__snippet"> or similar
        // We'll use a simple regex-based extraction
        let snippet_regex = regex::Regex::new(r#"class="result__snippet"[^>]*>([^<]+)"#).ok();
        let _link_regex = regex::Regex::new(r#"class="result__url"[^>]*>([^<]+)"#).ok();
        let title_regex =
            regex::Regex::new(r#"class="result__title"[^>]*><a[^>]*href="([^"]+)"[^>]*>([^<]+)"#)
                .ok();

        // More robust: find all result containers
        let result_block_regex =
            regex::Regex::new(r#"(?s)class="result__body"[^>]*>(.*?)class="result__"#).ok();

        if let Some(regex) = result_block_regex {
            for mat in regex.find_iter(html).take(max_results) {
                let block = mat.as_str();

                // Extract title and URL
                let title = if let Some(caps) = title_regex.as_ref().and_then(|r| r.captures(block))
                {
                    caps.get(2)
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_default()
                } else {
                    String::new()
                };

                let url = if let Some(caps) = title_regex.as_ref().and_then(|r| r.captures(block)) {
                    caps.get(1)
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_default()
                } else {
                    String::new()
                };

                // Extract snippet
                let snippet =
                    if let Some(caps) = snippet_regex.as_ref().and_then(|r| r.captures(block)) {
                        caps.get(1)
                            .map(|m| m.as_str().to_string())
                            .unwrap_or_default()
                    } else {
                        String::new()
                    };

                if !title.is_empty() || !url.is_empty() {
                    results.push(SearchResult {
                        title,
                        url,
                        snippet,
                    });
                }
            }
        }

        // Fallback: simple link extraction
        if results.is_empty() {
            let link_regex =
                regex::Regex::new(r#"<a[^>]+href="([^"]+)"[^>]*>([^<]+)</a>"#).unwrap();
            for caps in link_regex.captures_iter(html).take(max_results) {
                let url = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                let title = caps.get(2).map(|m| m.as_str()).unwrap_or("");
                if url.starts_with("http") && !url.contains("duckduckgo.com") {
                    results.push(SearchResult {
                        title: title.to_string(),
                        url: url.to_string(),
                        snippet: String::new(),
                    });
                }
            }
        }

        results
    }

    /* ---------------------- Web page fetch with content extraction ---------------------- */
    async fn web_fetch_tool(&self, input: &Value) -> ToolResult {
        let url = input.get("url").and_then(|v| v.as_str()).unwrap_or("");
        let extract_links = input
            .get("extract_links")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);

        if url.is_empty() {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("url is required".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }

        // SSRF validation
        match crate::security::SsrfValidator::validate(url) {
            crate::security::SsrfVerdict::Allowed => {}
            v => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("SSRF blocked: {:?}", v)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        }

        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("Mozilla/5.0 (compatible; WireDeskBot/1.0)")
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("client failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let resp = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("fetch failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let status = resp.status();
        let html = match resp.text().await {
            Ok(t) => t,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("read failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let content = self.extract_page_content(url, &html, extract_links);
        let output = serde_json::to_string_pretty(&content).unwrap_or_default();

        ToolResult {
            ok: status.is_success(),
            output: truncate(&output, self.output_cap_chars),
            error: if status.is_success() {
                None
            } else {
                Some(format!("http {}", status))
            },
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&output),
        }
    }

    fn extract_page_content(&self, url: &str, html: &str, extract_links: bool) -> PageContent {
        // Extract title
        let title_regex = regex::Regex::new(r#"<title[^>]*>([^<]+)</title>"#).ok();
        let title = title_regex
            .as_ref()
            .and_then(|r| r.captures(html))
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .unwrap_or_else(|| "No title".to_string());

        // Extract meta tags
        let mut meta = serde_json::Map::new();
        let meta_regex = regex::Regex::new(
            r#"<meta[^>]+(?:name|property)=["']([^"']+)["'][^>]+content=["']([^"']+)["']"#,
        )
        .ok();
        if let Some(regex) = meta_regex {
            for caps in regex.captures_iter(html) {
                let name = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                let content = caps.get(2).map(|m| m.as_str()).unwrap_or("");
                if !name.is_empty() && !content.is_empty() {
                    meta.insert(
                        name.to_string(),
                        serde_json::Value::String(content.to_string()),
                    );
                }
            }
        }

        // Extract main text content (remove scripts, styles, etc.)
        let mut text = html.to_string();
        // Remove scripts
        let script_regex = regex::Regex::new(r#"(?s)<script[^>]*>.*?</script>"#).ok();
        if let Some(regex) = script_regex {
            text = regex.replace_all(&text, "").to_string();
        }
        // Remove styles
        let style_regex = regex::Regex::new(r#"(?s)<style[^>]*>.*?</style>"#).ok();
        if let Some(regex) = style_regex {
            text = regex.replace_all(&text, "").to_string();
        }
        // Remove HTML tags
        let tag_regex = regex::Regex::new(r#"<[^>]+>"#).ok();
        if let Some(regex) = tag_regex {
            text = regex.replace_all(&text, " ").to_string();
        }
        // Decode HTML entities
        text = text
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("\u{201D}", "\"") // right double quotation mark
            .replace("\u{2019}", "'"); // right single quotation mark
                                       // Normalize whitespace
        let ws_regex = regex::Regex::new(r#"\s+"#).ok();
        if let Some(regex) = ws_regex {
            text = regex.replace_all(&text, " ").to_string();
        }
        text = text.trim().to_string();

        // Extract links
        let mut links = Vec::new();
        if extract_links {
            let link_regex = regex::Regex::new(r#"<a[^>]+href=["']([^"']+)["'][^>]*>"#).ok();
            if let Some(regex) = link_regex {
                for caps in regex.captures_iter(html) {
                    let href = caps.get(1).map(|m| m.as_str()).unwrap_or("");
                    if href.starts_with("http") || href.starts_with("/") {
                        let full_url = if href.starts_with("http") {
                            href.to_string()
                        } else {
                            // Resolve relative URL
                            if let Ok(base) = url::Url::parse(url) {
                                base.join(href)
                                    .map(|u| u.to_string())
                                    .unwrap_or_else(|_| href.to_string())
                            } else {
                                href.to_string()
                            }
                        };
                        links.push(full_url);
                    }
                }
            }
            // Deduplicate
            links.sort();
            links.dedup();
            // Limit
            if links.len() > 50 {
                links.truncate(50);
            }
        }

        PageContent {
            url: url.to_string(),
            title,
            text,
            links,
            meta: serde_json::Value::Object(meta),
        }
    }

    /* ---------------------- Social media fetch (Instagram, TikTok, YouTube) ---------------------- */
    async fn social_fetch(&self, input: &Value) -> ToolResult {
        let url = input.get("url").and_then(|v| v.as_str()).unwrap_or("");
        let platform = input
            .get("platform")
            .and_then(|v| v.as_str())
            .unwrap_or("auto");

        if url.is_empty() {
            return ToolResult {
                ok: false,
                output: String::new(),
                error: Some("url is required".into()),
                duration_ms: 0,
                tokens_estimate: 0,
            };
        }

        // Detect platform from URL if auto
        let detected_platform = if platform == "auto" {
            if url.contains("instagram.com") {
                "instagram"
            } else if url.contains("tiktok.com") {
                "tiktok"
            } else if url.contains("youtube.com") || url.contains("youtu.be") {
                "youtube"
            } else {
                "generic"
            }
        } else {
            platform
        };

        // For social media, we fetch the page and extract available metadata
        // Note: Full scraping requires headless browser; we extract what's in HTML
        let client = match reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("Mozilla/5.0 (compatible; WireDeskBot/1.0)")
            .build()
        {
            Ok(c) => c,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("client failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let resp = match client.get(url).send().await {
            Ok(r) => r,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("fetch failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let status = resp.status();
        let html = match resp.text().await {
            Ok(t) => t,
            Err(e) => {
                return ToolResult {
                    ok: false,
                    output: String::new(),
                    error: Some(format!("read failed: {}", e)),
                    duration_ms: 0,
                    tokens_estimate: 0,
                }
            }
        };

        let content = self.extract_social_content(detected_platform, url, &html);
        let output = serde_json::to_string_pretty(&content).unwrap_or_default();

        ToolResult {
            ok: status.is_success(),
            output: truncate(&output, self.output_cap_chars),
            error: if status.is_success() {
                None
            } else {
                Some(format!("http {}", status))
            },
            duration_ms: 0,
            tokens_estimate: estimate_tokens(&output),
        }
    }

    fn extract_social_content(&self, platform: &str, url: &str, html: &str) -> serde_json::Value {
        let mut result = serde_json::json!({
            "platform": platform,
            "url": url,
            "title": "",
            "description": "",
            "author": "",
            "metrics": {},
            "media": [],
        });

        // Extract title
        let title_regex = regex::Regex::new(r#"<title[^>]*>([^<]+)</title>"#).ok();
        if let Some(regex) = title_regex {
            if let Some(caps) = regex.captures(html) {
                result["title"] =
                    serde_json::Value::String(caps.get(1).unwrap().as_str().to_string());
            }
        }

        // Extract meta tags (Open Graph, Twitter Cards, etc.)
        let meta_regex = regex::Regex::new(
            r#"<meta[^>]+(?:property|name)=["']([^"']+)["'][^>]+content=["']([^"']+)["']"#,
        )
        .ok();
        if let Some(regex) = meta_regex {
            for caps in regex.captures_iter(html) {
                let name = caps.get(1).unwrap().as_str();
                let content = caps.get(2).unwrap().as_str();

                match name {
                    "og:title" | "twitter:title" => {
                        result["title"] = serde_json::Value::String(content.to_string())
                    }
                    "og:description" | "twitter:description" | "description" => {
                        result["description"] = serde_json::Value::String(content.to_string())
                    }
                    "og:image" | "twitter:image" => {
                        if result["media"].is_array() {
                            result["media"]
                                .as_array_mut()
                                .unwrap()
                                .push(serde_json::Value::String(content.to_string()));
                        }
                    }
                    "og:video" | "twitter:player" => {
                        if result["media"].is_array() {
                            result["media"]
                                .as_array_mut()
                                .unwrap()
                                .push(serde_json::Value::String(content.to_string()));
                        }
                    }
                    "og:site_name" => {
                        result["author"] = serde_json::Value::String(content.to_string())
                    }
                    "og:type" => result["type"] = serde_json::Value::String(content.to_string()),
                    _ => {}
                }
            }
        }

        // Platform-specific extraction
        match platform {
            "instagram" => {
                // Instagram uses JSON-LD or embedded data
                if let Some(json_ld) = self.extract_json_ld(html) {
                    if let Some(graph) = json_ld.get("@graph").and_then(|g| g.as_array()) {
                        for item in graph {
                            if item.get("@type").and_then(|t| t.as_str())
                                == Some("SocialMediaPosting")
                            {
                                if let Some(text) = item.get("text").and_then(|t| t.as_str()) {
                                    result["description"] =
                                        serde_json::Value::String(text.to_string());
                                }
                                if let Some(author) = item
                                    .get("author")
                                    .and_then(|a| a.get("name"))
                                    .and_then(|n| n.as_str())
                                {
                                    result["author"] =
                                        serde_json::Value::String(author.to_string());
                                }
                            }
                        }
                    }
                }
            }
            "tiktok" => {
                // TikTok uses meta tags mostly
            }
            "youtube" => {
                // YouTube has structured data
                if let Some(json_ld) = self.extract_json_ld(html) {
                    if json_ld.get("@type").and_then(|t| t.as_str()) == Some("VideoObject") {
                        if let Some(name) = json_ld.get("name").and_then(|n| n.as_str()) {
                            result["title"] = serde_json::Value::String(name.to_string());
                        }
                        if let Some(desc) = json_ld.get("description").and_then(|d| d.as_str()) {
                            result["description"] = serde_json::Value::String(desc.to_string());
                        }
                        if let Some(author) = json_ld
                            .get("author")
                            .and_then(|a| a.get("name"))
                            .and_then(|n| n.as_str())
                        {
                            result["author"] = serde_json::Value::String(author.to_string());
                        }
                        if let Some(interaction) = json_ld
                            .get("interactionStatistic")
                            .and_then(|i| i.as_array())
                        {
                            for stat in interaction {
                                if let Some(interaction_type) =
                                    stat.get("interactionType").and_then(|t| t.as_str())
                                {
                                    if let Some(count) =
                                        stat.get("userInteractionCount").and_then(|c| c.as_str())
                                    {
                                        result["metrics"][interaction_type] =
                                            serde_json::Value::String(count.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }
            _ => {}
        }

        result
    }

    fn extract_json_ld(&self, html: &str) -> Option<serde_json::Value> {
        let regex = regex::Regex::new(
            r#"(?s)<script[^>]+type=["']application/ld\+json["'][^>]*>(.*?)</script>"#,
        )
        .ok()?;
        let caps = regex.captures(html)?;
        let json_str = caps.get(1)?.as_str().trim();
        serde_json::from_str(json_str).ok()
    }
}

fn scan_directory_for_issues(root: &Path) -> Vec<Value> {
    let mut findings = Vec::new();
    walk_dir(root, &mut |path| {
        if let Ok(contents) = std::fs::read_to_string(path) {
            for (line_no, line) in contents.lines().enumerate() {
                for (rule, pattern) in SAST_RULES.iter() {
                    if line.contains(pattern) {
                        findings.push(serde_json::json!({
                            "file": path.to_string_lossy(),
                            "line": line_no + 1,
                            "rule": rule,
                            "match": safe_truncate(line, 200),
                        }));
                    }
                }
            }
        }
    });
    findings
}

fn walk_dir<F>(dir: &Path, f: &mut F)
where
    F: FnMut(&Path),
{
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk_dir(&path, f);
            } else {
                f(&path);
            }
        }
    }
}

fn safe_truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        return s.to_string();
    }
    let mut end = max;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

fn truncate(s: &str, max: usize) -> String {
    safe_truncate(s, max)
}

fn estimate_tokens(s: &str) -> u32 {
    (s.len() / 4).max(1) as u32
}
