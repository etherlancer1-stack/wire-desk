#!/bin/bash
# Wire Desk - Stop All Services
# Stops all Wire Desk services gracefully

set -euo pipefail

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
echo "Wire Desk - Stopping All Services"
echo "=========================================="
echo ""

# Function to stop service by PID file
stop_service() {
  local name=$1
  local pid_file=$2
  
  if [ -f "${pid_file}" ]; then
    local pid=$(cat "${pid_file}")
    if kill -0 "${pid}" 2>/dev/null; then
      log_info "Stopping ${name} (PID: ${pid})..."
      kill "${pid}" 2>/dev/null
      sleep 2
      if kill -0 "${pid}" 2>/dev/null; then
        log_warn "${name} still running, forcing kill..."
        kill -9 "${pid}" 2>/dev/null
      fi
      log_success "${name} stopped"
    else
      log_warn "${name} not running (stale PID file)"
    fi
    rm -f "${pid_file}"
  else
    log_info "${name} PID file not found, checking ports..."
  fi
}

# Stop services in reverse order
log_info "Stopping Wire Desk Frontend..."
stop_service "Wire Desk Frontend" "/tmp/wire-desk.pid"
pkill -f "npx serve.*8080" 2>/dev/null || true

log_info "Stopping Hermes Bridge..."
stop_service "Hermes Bridge" "/tmp/hermes-bridge.pid"
pkill -f "node hermes-bridge.js" 2>/dev/null || true

log_info "Stopping ARTEX Web Dashboard..."
stop_service "ARTEX Web Dashboard" "/tmp/artex-web.pid"
pkill -f "npm run start" 2>/dev/null || true
pkill -f "next-server" 2>/dev/null || true

log_info "Stopping ARTEX Backend..."
stop_service "ARTEX Backend" "/tmp/artex-backend.pid"
pkill -f "artex-server" 2>/dev/null || true

log_info "Stopping PostgreSQL..."
service postgresql stop 2>/dev/null || true
log_success "PostgreSQL stopped"

# Clean up any remaining processes on our ports
for port in 8080 8085 8787 8788 3000 5432; do
  if lsof -Pi :${port} -sTCP:LISTEN -t >/dev/null 2>&1; then
    log_warn "Port ${port} still in use, forcing cleanup..."
    lsof -Pi :${port} -sTCP:LISTEN -t | xargs kill -9 2>/dev/null || true
  fi
done

echo ""
log_success "All services stopped!"
echo ""
EOF
chmod +x /workspace/app/deployment/scripts/stop-services.sh