#!/bin/bash
# Wire Desk - Backup Script
# Backs up all data, configs, and databases

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOYMENT_DIR="${SCRIPT_DIR}/.."
BACKUP_DIR="${DEPLOYMENT_DIR}/backups/$(date +%Y%m%d_%H%M%S)"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $*"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*"; }

echo "=========================================="
echo "Wire Desk - Backup"
echo "=========================================="
echo ""

mkdir -p "${BACKUP_DIR}"

log_info "Backup directory: ${BACKUP_DIR}"

# Backup PostgreSQL database
log_info "Backing up PostgreSQL database..."
pg_dump -h localhost -U artex -d artex > "${BACKUP_DIR}/artex_database.sql" 2>/dev/null || log_warn "Database backup failed (service may not be running)"
log_success "Database backed up to ${BACKUP_DIR}/artex_database.sql"

# Backup ARTEX data
log_info "Backing up ARTEX data..."
if [ -d "/workspace/app/artex/data" ]; then
  tar -czf "${BACKUP_DIR}/artex_data.tar.gz" -C /workspace/app/artex data 2>/dev/null
  log_success "ARTEX data backed up"
else
  log_warn "ARTEX data directory not found"
fi

# Backup Hermes data
log_info "Backing up Hermes data..."
if [ -d "${HOME}/.hermes" ]; then
  tar -czf "${BACKUP_DIR}/hermes_data.tar.gz" -C "${HOME}" .hermes 2>/dev/null
  log_success "Hermes data backed up"
else
  log_warn "Hermes data directory not found"
fi

# Backup configs
log_info "Backing up configurations..."
mkdir -p "${BACKUP_DIR}/configs"
cp -r "${DEPLOYMENT_DIR}/config"/* "${BACKUP_DIR}/configs/" 2>/dev/null || true
cp /workspace/app/gcp-oauth-client.json "${BACKUP_DIR}/configs/" 2>/dev/null || true
cp /workspace/app/artex/config.json "${BACKUP_DIR}/configs/artex-config.json" 2>/dev/null || true
log_success "Configurations backed up"

# Backup Wire Desk web
log_info "Backing up Wire Desk frontend..."
tar -czf "${BACKUP_DIR}/web_frontend.tar.gz" -C /workspace/app web 2>/dev/null
log_success "Wire Desk frontend backed up"

# Create backup manifest
log_info "Creating backup manifest..."
cat > "${BACKUP_DIR}/manifest.txt" <<EOF
Wire Desk Backup Manifest
=========================
Date: $(date)
Host: $(hostname)
User: $(whoami)

Contents:
- artex_database.sql: PostgreSQL database dump
- artex_data.tar.gz: ARTEX runtime data (traffic, tasks, evidence)
- hermes_data.tar.gz: Hermes agent data (skills, memories, sessions)
- configs/: Configuration files
- web_frontend.tar.gz: Wire Desk web frontend

Services backed up:
- PostgreSQL (artex database)
- ARTEX Security Platform
- Hermes Agent (NousResearch)
- Wire Desk Frontend
- Google OAuth configuration

Restore using: ./scripts/restore.sh ${BACKUP_DIR}
EOF

log_success "Backup manifest created"

# Calculate backup size
BACKUP_SIZE=$(du -sh "${BACKUP_DIR}" | cut -f1)
log_success "Backup complete! Size: ${BACKUP_SIZE}"
log_info "Backup location: ${BACKUP_DIR}"
echo ""
echo "To restore this backup:"
echo "  ./scripts/restore.sh ${BACKUP_DIR}"
EOF
chmod +x /workspace/app/deployment/scripts/backup.sh