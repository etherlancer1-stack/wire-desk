# Wire Desk Deployment Guide

Complete deployment guide for Wire Desk AI & Cyber Workspace with ARTEX Security Platform, Hermes Agent, Google OAuth 2.0, and Kali Linux Toolset.

## Overview

Wire Desk is a comprehensive AI & Cybersecurity workspace that integrates:

- **Wire Desk Frontend** (port 8080) - Monochrome workspace UI with 9 sections
- **Hermes Bridge API** (port 8085) - HTTP bridge to Hermes Agent
- **Hermes Agent** (NousResearch) - Personal AI agent with 58 tools
- **ARTEX Security Platform** (ports 8787/8788) - Go-based security orchestration
- **ARTEX Web Dashboard** (port 3000) - Next.js 16 security operations UI
- **PostgreSQL** (port 5432) - Database for ARTEX
- **Google OAuth 2.0** - Authentication for Google Workspace & Cloud APIs

## Quick Start

```bash
# 1. Clone and enter deployment directory
cd deployment

# 2. Make scripts executable
chmod +x scripts/*.sh

# 3. Configure Google OAuth
./scripts/setup-google-oauth.sh

# 4. Install Hermes Agent
./scripts/setup-hermes.sh

# 5. Build ARTEX Platform
./scripts/setup-artex.sh

# 6. Load ARTEX skills into Hermes
./scripts/load-artex-skills.sh

# 7. Start all services
./scripts/start-services.sh

# 8. Verify health
./scripts/health-check.sh

# 9. Open Wire Desk
open http://localhost:8080
```

## Prerequisites

### System Requirements
- Linux (Ubuntu 22.04+, Debian 12+, or similar)
- 8GB+ RAM (16GB recommended)
- 20GB+ disk space
- Docker (optional, for containerized deployment)

### Required Software
```bash
# Install dependencies
apt-get update && apt-get install -y \
  git \
  curl \
  python3.14 \
  python3.14-venv \
  nodejs \
  npm \
  golang-go \
  postgresql \
  postgresql-contrib \
  ripgrep \
  ffmpeg \
  chromium-browser
```

### API Keys Required
- **OpenRouter API Key** - For LLM access (set in `.env`)
- **Google OAuth Credentials** - Pre-configured in manifest

## Google OAuth 2.0 Setup

The deployment includes pre-configured Google OAuth credentials:

```
Client ID: 822212329688-fho7hd2na65po161skqi7bmognk2cm2o.apps.googleusercontent.com
Project ID: deep-lore-516214-e8
```

### Required Google Cloud APIs
Enable these APIs in Google Cloud Console:
- Gmail API
- Google Drive API
- Google Calendar API
- People API
- Google Sheets API
- Google Docs API
- Photos Library API
- YouTube Data API v3
- Cloud Storage API
- Cloud Functions API
- Cloud Run API
- Compute Engine API
- Kubernetes Engine API
- Pub/Sub API
- BigQuery API
- Firestore API
- Secret Manager API
- Identity Toolkit API

### Redirect URIs (pre-configured)
- http://localhost:3000/api/auth/callback/google
- http://localhost:8080/api/auth/callback/google
- http://localhost:8787/api/auth/callback/google

### JavaScript Origins (pre-configured)
- http://localhost:3000
- http://localhost:8080
- http://localhost:8787

## Service Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Wire Desk Frontend (8080)                 │
│  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌────────┐ │
│  │ Command │ │Projects │ │Artifacts│ │ Agents  │ │Knowledge│
│  │ & Chat  │ │         │ │ Studio  │ │         │ │ Memory  │
│  └─────────┘ └─────────┘ └─────────┘ └─────────┘ └────────┘ │
│  ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌─────────┐ ┌────────┐ │
│  │Earnings │ │ SecOps  │ │Tool Vault│ │ Deploy  │ │ Google  │
│  │Bounties │ │ & OSINT │ │  (196)  │ │ & Auth  │ │ OAuth   │
│  └─────────┘ └─────────┘ └─────────┘ └─────────┘ └────────┘ │
└─────────────────────────────────────────────────────────────┘
                              │
          ┌───────────────────┼───────────────────┐
          ▼                   ▼                   ▼
┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│  Hermes Bridge   │ │   ARTEX Backend  │ │   PostgreSQL     │
│   (port 8085)    │ │   (port 8787)    │ │   (port 5432)    │
└──────────────────┘ └──────────────────┘ └──────────────────┘
          │                   │                   │
          ▼                   ▼                   ▼
┌──────────────────┐ ┌──────────────────┐ ┌──────────────────┐
│  Hermes Agent    │ │  ARTEX Traffic   │ │  ARTEX Data      │
│  (NousResearch)  │ │   Proxy (8788)   │ │  (tasks, traffic)│
└──────────────────┘ └──────────────────┘ └──────────────────┘
          │                   │
          ▼                   ▼
┌──────────────────┐ ┌──────────────────┐
│  58 Tools +      │ │  ARTEX Skills    │
│  ARTEX Skills    │ │  (9 skills)      │
└──────────────────┘ └──────────────────┘
```

## Tool Vault Inventory (196 Tools)

| Category | Count | Description |
|----------|-------|-------------|
| NETWORK | 4 | nmap, masscan, zmap, rustscan |
| WEB | 6 | nuclei, httpx, ffuf, feroxbuster, dalfox, sqlmap |
| OSINT | 5 | subfinder, amass, theharvester, shodan, censys |
| CRYPTO | 4 | hashcat, john, openssl, gpg |
| AI | 3 | llm-cli, aider, fabric |
| DEBUG | 5 | gdb, lldb, strace, ltrace, bpftrace |
| **HERMES** | **58** | NousResearch agent tools |
| **ARTEX** | **23** | Security platform tools |
| **KALI** | **85** | Full Kali Linux toolset |
| **GOOGLE** | **18** | Workspace & Cloud APIs |

## ARTEX Skills (9)

| Skill | Category | Description |
|-------|----------|-------------|
| api-recon | reconnaissance | API endpoint discovery |
| api-security | vulnerability-testing | Auth/JWT/GraphQL testing |
| bbot-recon | reconnaissance | Recursive event-graph recon |
| codeaudit | code-review | White-box source audit |
| patch-diff | vulnerability-research | CVE patch diffing |
| playwright-cli | browser-automation | Browser security testing |
| rea | reverse-engineering | Binary/package analysis |
| scopesentry | platform-management | ScopeSentry operations |
| third-party-code-review | supply-chain | Dependency review |

## Google Workspace & Cloud Tools (18)

### Workspace
- Gmail, Drive, Calendar, Contacts, Sheets, Docs, Photos, YouTube

### Cloud Platform
- Cloud Storage, Cloud Functions, Cloud Run, Compute Engine, GKE
- Pub/Sub, BigQuery, Firestore, Secret Manager, Identity Platform

## Configuration Files

All configurations are in `deployment/config/`:

| File | Description |
|------|-------------|
| `gcp-oauth-client.json` | Google OAuth 2.0 client credentials |
| `gcp-service-account.json.template` | Service account template |
| `artex-config.json` | ARTEX platform configuration |
| `hermes-config.yaml` | Hermes Agent configuration |
| `wire-desk-config.json` | Wire Desk frontend configuration |
| `.env.template` | Environment variables template |

## Docker Deployment

```bash
# Build and start all services
docker-compose -f docker-compose.yml up -d

# View logs
docker-compose logs -f

# Stop services
docker-compose down
```

## Service Management

```bash
# Start all services
./scripts/start-services.sh

# Stop all services
./scripts/stop-services.sh

# Health check
./scripts/health-check.sh

# Backup
./scripts/backup.sh

# Restore
./scripts/restore.sh backups/20261130_120000
```

## Troubleshooting

### Common Issues

**ARTEX build fails:**
```bash
# Use Chinese Go proxy
GOPROXY=https://goproxy.cn,direct go build -o artex-server ./cmd/artex
```

**Hermes skills not loading:**
```bash
# Reload skills
cd hermes-agent && source ./activate && hermes skills list
```

**Google OAuth not working:**
- Verify redirect URIs in Google Cloud Console
- Check JavaScript origins match your deployment URLs
- Ensure all required APIs are enabled

**Port conflicts:**
```bash
# Check what's using ports
lsof -Pi :8080,8085,8787,8788,3000,5432 -sTCP:LISTEN
```

### Log Locations
- ARTEX Backend: `/tmp/artex-backend.log`
- ARTEX Web: `/tmp/artex-web.log`
- Hermes Bridge: `/tmp/hermes-bridge.log`
- Wire Desk: `/tmp/wire-desk.log`
- PostgreSQL: `/var/log/postgresql/`

## Security Considerations

1. **Never commit secrets** - Use `.env` file (gitignored)
2. **Rotate OAuth credentials** periodically
3. **Use service accounts** for server-to-server communication
4. **Enable database SSL** in production
5. **Restrict network access** with firewall rules
6. **Regular backups** - Run `./scripts/backup.sh` daily via cron

## Production Deployment

For production, consider:
- Reverse proxy (nginx) with SSL termination
- Systemd services for process management
- PostgreSQL with replication
- Load balancer for high availability
- Monitoring (Prometheus + Grafana)
- Log aggregation (ELK/Loki)

## Support

- GitHub: https://github.com/etherlancer1-stack/wire-desk
- Issues: Report bugs and feature requests
- Documentation: See `deployment/docs/` for detailed guides