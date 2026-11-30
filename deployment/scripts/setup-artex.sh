#!/bin/bash
# Wire Desk - ARTEX Platform Setup Script
# Builds and configures ARTEX Security Platform

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOYMENT_DIR="${SCRIPT_DIR}/.."
ARTEX_DIR="${DEPLOYMENT_DIR}/../artex"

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
echo "Wire Desk - ARTEX Platform Setup"
echo "=========================================="
echo ""

# Check if ARTEX directory exists
if [ ! -d "${ARTEX_DIR}" ]; then
  log_error "ARTEX directory not found at ${ARTEX_DIR}"
  exit 1
fi

cd "${ARTEX_DIR}"

# Install Go if not present
if ! command -v go &> /dev/null; then
  log_info "Installing Go..."
  apt-get update && apt-get install -y golang-go
fi

# Verify Go version
GO_VERSION=$(go version | awk '{print $3}')
log_info "Go version: ${GO_VERSION}"

# Install PostgreSQL if not present
if ! command -v psql &> /dev/null; then
  log_info "Installing PostgreSQL..."
  apt-get update && apt-get install -y postgresql postgresql-contrib
  service postgresql start
fi

# Create database and user
log_info "Setting up PostgreSQL database..."
sudo -u postgres psql -c "CREATE DATABASE artex;" 2>/dev/null || log_warn "Database may already exist"
sudo -u postgres psql -c "CREATE USER artex WITH PASSWORD 'artex';" 2>/dev/null || log_warn "User may already exist"
sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE artex TO artex;" 2>/dev/null
sudo -u postgres psql -d artex -c "GRANT ALL ON SCHEMA public TO artex;" 2>/dev/null

# Create ARTEX config
log_info "Creating ARTEX configuration..."
mkdir -p "${ARTEX_DIR}/data"
cat > "${ARTEX_DIR}/config.json" <<EOF
{
  "database": {
    "host": "127.0.0.1",
    "port": 5432,
    "user": "artex",
    "password": "artex",
    "dbname": "artex",
    "sslmode": "disable"
  },
  "skill_dir": "${ARTEX_DIR}/skills",
  "task_user_agents": {}
}
EOF

# Build ARTEX server
log_info "Building ARTEX server (this may take a few minutes)..."
GOPROXY=https://goproxy.cn,direct go build -o artex-server ./cmd/artex
chmod +x artex-server
log_success "ARTEX server built"

# Build ARTEX web UI
log_info "Building ARTEX web UI..."
cd "${ARTEX_DIR}/web"
npm install
npm run build
log_success "ARTEX web UI built"

# Verify ARTEX skills
log_info "Verifying ARTEX skills..."
ls -la "${ARTEX_DIR}/skills/"

# Test ARTEX server startup
log_info "Testing ARTEX server startup..."
cd "${ARTEX_DIR}"
timeout 10 ./artex-server -dev-insecure-no-isolation 2>&1 | head -20 || true

echo ""
log_success "ARTEX Platform setup complete!"
echo ""
echo "Next steps:"
echo "  1. Run './artex-server -dev-insecure-no-isolation' to start ARTEX backend"
echo "  2. Run 'cd web && npm run start' to start ARTEX web dashboard (port 3000)"
echo "  3. Access ARTEX at http://localhost:8787 (API) and http://localhost:3000 (Web UI)"
echo "  4. Run ./scripts/load-artex-skills.sh to load skills into Hermes"
EOF
chmod +x /workspace/app/deployment/scripts/setup-artex.sh