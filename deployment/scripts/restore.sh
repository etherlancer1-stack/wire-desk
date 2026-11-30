#!/bin/bash
# Wire Desk - Restore Script
# Restores from a backup created by backup.sh

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOYMENT_DIR="${SCRIPT_DIR}/.."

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

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup_directory>"
  echo ""
  echo "Available backups:"
  ls -la "${DEPLOYMENT_DIR}/backups/" 2>/dev/null | grep ^d | awk '{print "  " $9}' | grep -v "^\.$" | grep -v "^\.\.$" || echo "  No backups found"
  exit 1
fi

BACKUP_DIR="$1"

if [ ! -d "${BACKUP_DIR}" ]; then
  log_error "Backup directory not found: ${BACKUP_DIR}"
  exit 1
fi

echo "=========================================="
echo "Wire Desk - Restore"
echo "=========================================="
echo ""
log_warn "This will overwrite current data!"
read -p "Are you sure you want to continue? (yes/no): " confirm

if [ "${confirm}" != "yes" ]; then
  log_info "Restore cancelled"
  exit 0
fi

# Stop services first
log_info "Stopping services..."
"${SCRIPT_DIR}/stop-services.sh"

# Restore PostgreSQL
if [ -f "${BACKUP_DIR}/artex_database.sql" ]; then
  log_info "Restoring PostgreSQL database..."
  service postgresql start
  sleep 3
  psql -h localhost -U artex -d artex < "${BACKUP_DIR}/artex_database.sql" 2>/dev/null || log_warn "Database restore may have had issues"
  log_success "Database restored"
fi

# Restore ARTEX data
if [ -f "${BACKUP_DIR}/artex_data.tar.gz" ]; then
  log_info "Restoring ARTEX data..."
  tar -xzf "${BACKUP_DIR}/artex_data.tar.gz" -C /workspace/app/artex 2>/dev/null
  log_success "ARTEX data restored"
fi

# Restore Hermes data
if [ -f "${BACKUP_DIR}/hermes_data.tar.gz" ]; then
  log_info "Restoring Hermes data..."
  tar -xzf "${BACKUP_DIR}/hermes_data.tar.gz" -C "${HOME}" 2>/dev/null
  log_success "Hermes data restored"
fi

# Restore configs
if [ -d "${BACKUP_DIR}/configs" ]; then
  log_info "Restoring configurations..."
  cp -r "${BACKUP_DIR}/configs"/* "${DEPLOYMENT_DIR}/config/" 2>/dev/null || true
  cp "${BACKUP_DIR}/configs/gcp-oauth-client.json" /workspace/app/ 2>/dev/null || true
  cp "${BACKUP_DIR}/configs/artex-config.json" /workspace/app/artex/config.json 2>/dev/null || true
  log_success "Configurations restored"
fi

# Restore Wire Desk frontend
if [ -f "${BACKUP_DIR}/web_frontend.tar.gz" ]; then
  log_info "Restoring Wire Desk frontend..."
  tar -xzf "${BACKUP_DIR}/web_frontend.tar.gz" -C /workspace/app 2>/dev/null
  log_success "Wire Desk frontend restored"
fi

echo ""
log_success "Restore complete!"
echo ""
echo "Next steps:"
echo "  1. Run ./scripts/start-services.sh"
echo "  2. Run ./scripts/health-check.sh"
EOF
chmod +x /workspace/app/deployment/scripts/restore.sh