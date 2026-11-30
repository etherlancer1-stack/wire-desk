# ARTEX Skills Reference

Complete reference for all 9 ARTEX security skills integrated into Hermes Agent.

## Overview

ARTEX (Autonomous Reconnaissance & Testing EXecutor) is a Go-based security orchestration platform with a skills framework for specialized security tasks. All 9 skills are automatically loaded into Hermes Agent for immediate use.

## Skill Categories

| Category | Skills |
|----------|--------|
| Reconnaissance | api-recon, bbot-recon |
| Vulnerability Testing | api-security, codeaudit |
| Vulnerability Research | patch-diff |
| Browser Automation | playwright-cli |
| Reverse Engineering | rea |
| Platform Management | scopesentry |
| Supply Chain | third-party-code-review |

---

## 1. api-recon — API Reconnaissance

**Purpose**: Discover API endpoints, parameters, and frontend routes for authorized targets.

**Location**: `artex/skills/api-recon/`

**Key Scripts**:
- `harvest_static.py` - Static JS bundle analysis
- `extract_route_map.py` - Frontend route extraction
- `runtime_harvest.js` - Puppeteer-based dynamic analysis
- `preload.js` - Browser hook injection

**Usage**:
```bash
# Via Hermes
hermes skill run api-recon "target: https://example.com"

# Direct via ARTEX
bbot -s example.com -m crt,certspotter,wayback -n api-recon
```

**Outputs**:
- `api_static.txt` - Static endpoint list
- `routes.txt` - Frontend routes
- `param_samples.json` - Parameter samples
- `params_merged.json` - Merged parameter definitions

**Phases**:
1. **Static** - JS bundle harvesting
2. **Runtime** - Dynamic enumeration with mock auth
3. **Parameter Matrix** - Multi-sample parameter inference
4. **Diff** - Cross-environment comparison

---

## 2. api-security — API Security Testing

**Purpose**: Authorized offensive testing of REST, GraphQL, WebSocket, and SOAP APIs.

**Location**: `artex/skills/api-security/`

**Focus Areas**:
- Authentication/Authorization flaws (BOLA, IDOR, BFLA)
- JWT and OAuth weaknesses
- GraphQL-specific abuse (introspection, batching, depth)
- Input validation bypasses
- Business logic vulnerabilities
- Rate-limit trust confusion
- Excessive data exposure

**Usage**:
```bash
hermes skill run api-security "target: https://api.example.com"
```

---

## 3. bbot-recon — Recursive Reconnaissance

**Purpose**: Breadth-first reconnaissance using BBOT (recursive event-graph scanner) with program-policy gates.

**Location**: `artex/skills/bbot-recon/`

**Modes**:
- **Mode P (Passive)**: Zero-touch, target never contacted
  - Modules: crt, certspotter, dnsdumpster, hackertarget, anubisdb, rapiddns, subdomaincenter, urlscan, myssl, wayback, asn, shodan_idb, ipneighbor, dnscaa, dnstlsrpt, emailformat, pgp, skymem
- **Mode A (Active)**: When program allows active scanning
  - Modules: dnsresolve, dnscommonsrv, baddns, sslcert, robots, securitytxt, oauth, graphql_introspection, fingerprintx, reflected_parameters, retirejs, badsecrets, gowitness, iis_shortnames, filedownload, newsletters, hunt
- **Loud/Invasive**: Explicit permission only
  - Modules: paramminer, virtualhost, waf_bypass, dnsbrute, portscan, nuclei, legba, medusa

**Usage**:
```bash
hermes skill run bbot-recon "target: example.com mode: passive"
```

---

## 4. codeaudit — White-Box Code Audit

**Purpose**: Attacker-first forward analysis from user-controllable inputs to dangerous sinks.

**Location**: `artex/skills/codeaudit/`

**Methodology**:
1. **Input Mapping** - Identify all user-controllable entry points
2. **Taint Tracking** - Follow data flow through application
3. **Sink Identification** - Locate dangerous operations (SQL, RCE, XSS, etc.)
4. **Path Analysis** - Verify exploitability of taint paths
5. **PoC Generation** - Create minimal reproducible exploits

**Usage**:
```bash
hermes skill run codeaudit "repo: https://github.com/org/repo"
```

---

## 5. patch-diff — Patch Diffing & Root Cause Analysis

**Purpose**: Recover vulnerabilities from vendor fixes (CVE patches, Patch Tuesday, backports).

**Location**: `artex/skills/patch-diff/`

**Workflow**:
1. **Diff Collection** - Compare patched vs unpatched builds
2. **Guard Inference** - Identify added validation/checks
3. **Bug Class Classification** - Categorize vulnerability type
4. **PoC Verification** - Crash only unpatched version

**Usage**:
```bash
hermes skill run patch-diff "cve: CVE-2024-XXXX"
```

---

## 6. playwright-cli — Browser Automation

**Purpose**: Playwright-based browser automation for security testing.

**Location**: `artex/skills/playwright-cli/`

**References**:
- `element-attributes.md` - Element interaction
- `playwright-tests.md` - Test patterns
- `request-mocking.md` - Network mocking
- `running-code.md` - Code execution
- `session-management.md` - Auth handling
- `storage-state.md` - Cookie/session persistence
- `test-generation.md` - Auto test generation
- `tracing.md` - Execution tracing
- `video-recording.md` - Visual documentation

**Usage**:
```bash
hermes skill run playwright-cli "action: navigate url: https://target.com"
```

---

## 7. rea — Reverse Engineering Assistant

**Purpose**: Static analysis of binaries and application packages.

**Location**: `artex/skills/rea/`

**Supported Formats**:
- **Executables**: ELF, PE, Mach-O
- **Mobile**: APK, IPA, HAP
- **Web**: WASM, JS bundles
- **Archives**: ZIP, JAR

**Capabilities**:
- Embedded secret extraction
- Hardcoded endpoint discovery
- Native library review
- String/constant extraction
- Managed code structure analysis
- Deobfuscation assistance

**Usage**:
```bash
hermes skill run rea "file: /path/to/binary"
```

---

## 8. scopesentry — ScopeSentry Platform Operations

**Purpose**: Manage ScopeSentry security scanning platform.

**Location**: `artex/skills/scopesentry/`

**Operations**:
- Project management
- Task creation and monitoring
- Template management
- Asset inventory
- Scan result retrieval
- Node management

**Usage**:
```bash
hermes skill run scopesentry "action: create_scan target: example.com"
```

---

## 9. third-party-code-review — Supply Chain Security

**Purpose**: Automated third-party dependency security review.

**Location**: `artex/skills/third-party-code-review/`

**Features**:
- SBOM generation and analysis
- Vulnerable dependency detection
- License compliance checking
- Malicious package detection
- Transitive dependency analysis

**Usage**:
```bash
hermes skill run third-party-code-review "repo: https://github.com/org/repo"
```

---

## Hermes Integration

All skills are accessible via Hermes Agent:

### List Skills
```bash
hermes skills list
```

### View Skill Details
```bash
hermes skill view api-recon
```

### Run Skill
```bash
hermes skill run api-recon "target: https://example.com"
```

### Install/Update Skills
```bash
# From ARTEX source
cp -r /workspace/app/artex/skills/* ~/.hermes/skills/
hermes skills list
```

---

## Wire Desk Tool Vault

Skills appear as tools in Wire Desk Tool Vault under **ARTEX** category:

| Tool ID | Name | Category | Installed |
|---------|------|----------|-----------|
| artex-api-recon | ARTEX API Recon | ARTEX | ✅ |
| artex-bbot-recon | ARTEX BBOT Recon | ARTEX | ✅ |
| artex-codeaudit | ARTEX Code Audit | ARTEX | ✅ |
| artex-patch-diff | ARTEX Patch Diff | ARTEX | ✅ |
| artex-playwright-cli | ARTEX Playwright CLI | ARTEX | ✅ |
| artex-rea | ARTEX REA | ARTEX | ✅ |
| artex-scopesentry | ARTEX ScopeSentry | ARTEX | ✅ |
| artex-third-party-review | ARTEX Third-Party Code Review | ARTEX | ✅ |

### Engine Tools (also in ARTEX category)
| Tool ID | Name | Description |
|---------|------|-------------|
| artex-intercept | ARTEX Intercept Engine | Real-time traffic interception |
| artex-target-gate | ARTEX Target Gate | Target validation & access control |
| artex-stateful-guard | ARTEX Stateful Guard | Protocol analysis & anomaly detection |
| artex-risk-engine | ARTEX Risk Engine | Dynamic risk scoring |
| artex-traffic-capture | ARTEX Traffic Capture | HAR/PCAP capture & archival |
| artex-traffic-replay | ARTEX Traffic Replay | Replay with rewrite & mutation |
| artex-transparent-proxy | ARTEX Transparent Proxy | TLS interception |
| artex-socks5-proxy | ARTEX SOCKS5 Proxy | SOCKS5 with UDP/auth |
| artex-evidence-store | ARTEX Evidence Store | Cryptographic evidence |
| artex-server | ARTEX Server | Core orchestration server |
| artex-web-ui | ARTEX Web Dashboard | Next.js security UI |
| artex-chatbridge | ARTEX Chat Bridge | AI chat integration |
| artex-notify | ARTEX Notification System | Multi-channel alerting |
| artex-mcp-http | ARTEX MCP HTTP | MCP gateway for tools |

---

## Skill Development

### Creating New Skills

1. Create skill directory: `artex/skills/new-skill/`
2. Add `SKILL.md` with frontmatter:
```yaml
---
name: new-skill
description: "One sentence description."
version: 1.0.0
author: Your Name
license: MIT
platforms: [linux, macos]
metadata:
  hermes:
    tags: [tag1, tag2]
    category: reconnaissance
---
```
3. Add scripts in `scripts/` subdirectory
4. Add references in `references/`
5. Test with `hermes skill run new-skill`

### Skill Frontmatter Standards

| Field | Required | Description |
|-------|----------|-------------|
| name | Yes | Unique identifier |
| description | Yes | ≤60 chars, one sentence, ends with period |
| version | Yes | Semantic version |
| author | Yes | Human name first |
| license | Yes | SPDX identifier |
| platforms | Yes | OS list |
| metadata.hermes.tags | No | Searchable tags |
| metadata.hermes.category | No | Skill category |

---

## API Reference

### Hermes Bridge Endpoints for Skills

```
GET  /api/artex/skills              # List all ARTEX skills
GET  /api/artex/status              # ARTEX server health
GET  /api/artex/intercept           # Interception engine status
GET  /api/artex/traffic             # Traffic engine status
POST /api/artex/skills/load         # Load skill into Hermes
POST /api/artex/run-skill           # Execute skill via Hermes
```

### Example: Run Skill via API
```bash
curl -X POST http://localhost:8085/api/artex/run-skill \
  -H "Content-Type: application/json" \
  -d '{"skill": "api-recon", "args": "target: https://example.com"}'
```

---

## Best Practices

1. **Authorization First** - Always verify target is in scope
2. **Use Passive Mode** - Default to Mode P for reconnaissance
3. **Rate Limit** - Respect target infrastructure
4. **Document Findings** - Use ARTEX evidence store
5. **Chain Skills** - Combine recon → audit → exploit verification
6. **Update Regularly** - Pull latest skills from ARTEX repo

---

## Troubleshooting

**Skill not found in Hermes:**
```bash
# Verify skill exists in Hermes directory
ls ~/.hermes/skills/

# Reload skills
hermes skills list
```

**Skill execution fails:**
```bash
# Check skill dependencies
hermes skill view <skill-name>

# View skill logs
hermes --debug skill run <skill-name>
```

**ARTEX server not responding:**
```bash
# Check ARTEX status
curl http://localhost:8787/api/health

# Restart ARTEX
./scripts/stop-services.sh && ./scripts/start-services.sh
```