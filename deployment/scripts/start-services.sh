#!/bin/bash
# Wire Desk - Start All Services
# Starts all Wire Desk services in the correct order

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOYMENT_DIR="${SCRIPT_DIR}/.."
ARTEX_DIR="${DEPLOYMENT_DIR}/../artex"
HERMES_DIR="${DEPLOYMENT_DIR}/../hermes-agent"
WEB_DIR="${DEPLOYMENT_DIR}/../web"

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
echo "Wire Desk - Starting All Services"
echo "=========================================="
echo ""

# Load environment variables
if [ -f "${DEPLOYMENT_DIR}/config/.env" ]; then
  export $(grep -v '^#' "${DEPLOYMENT_DIR}/config/.env" | xargs)
  log_info "Loaded environment from .env"
else
  log_warn "No .env file found, using defaults"
fi

# Function to check if port is in use
check_port() {
  local port=$1
  if lsof -Pi :${port} -sTCP:LISTEN -t >/dev/null 2>&1; then
    return 0
  else
    return 1
  fi
}

# Function to wait for service
wait_for_service() {
  local name=$1
  local url=$2
  local max_attempts=30
  local attempt=1
  
  log_info "Waiting for ${name}..."
  while [ $attempt -le $max_attempts ]; do
    if curl -sf "${url}" >/dev/null 2>&1; then
      log_success "${name} is ready"
      return 0
    fi
    sleep 2
    attempt=$((attempt + 1))
  done
  log_error "${name} failed to start within timeout"
  return 1
}

# 1. Start PostgreSQL
log_info "Starting PostgreSQL..."
if ! service postgresql status >/dev/null 2>&1; then
  service postgresql start
  sleep 3
fi
log_success "PostgreSQL started"

# 2. Start ARTEX Backend
log_info "Starting ARTEX Backend (port 8787)..."
if check_port 8787; then
  log_warn "ARTEX Backend already running on port 8787"
else
  cd "${ARTEX_DIR}"
  nohup ./artex-server -dev-insecure-no-isolation > /tmp/artex-backend.log 2>&1 &
  ARTEX_PID=$!
  echo $ARTEX_PID > /tmp/artex-backend.pid
  sleep 5
  wait_for_service "ARTEX Backend" "http://localhost:8787/api/health"
fi

# 3. Start ARTEX Traffic Proxy
log_info "Starting ARTEX Traffic Proxy (port 8788)..."
if check_port 8788; then
  log_warn "ARTEX Traffic Proxy already running on port 8788"
else
  # Traffic proxy starts with ARTEX backend
  sleep 2
  wait_for_service "ARTEX Traffic Proxy" "http://localhost:8788/health"
fi

# 4. Start ARTEX Web Dashboard
log_info "Starting ARTEX Web Dashboard (port 3000)..."
if check_port 3000; then
  log_warn "ARTEX Web Dashboard already running on port 3000"
else
  cd "${ARTEX_DIR}/web"
  nohup npm run start > /tmp/artex-web.log 2>&1 &
  ARTEX_WEB_PID=$!
  echo $ARTEX_WEB_PID > /tmp/artex-web.pid
  sleep 10
  wait_for_service "ARTEX Web Dashboard" "http://localhost:3000"
fi

# 5. Start Hermes Bridge
log_info "Starting Hermes Bridge (port 8085)..."
if check_port 8085; then
  log_warn "Hermes Bridge already running on port 8085"
else
  cd "${DEPLOYMENT_DIR}/.."
  nohup node hermes-bridge.js > /tmp/hermes-bridge.log 2>&1 &
  HERMES_BRIDGE_PID=$!
  echo $HERMES_BRIDGE_PID > /tmp/hermes-bridge.pid
  sleep 3
  wait_for_service "Hermes Bridge" "http://localhost:8085/api/hermes/status"
fi

# 6. Start Wire Desk Frontend
log_info "Starting Wire Desk Frontend (port 8080)..."
if check_port 8080; then
  log_warn "Wire Desk Frontend already running on port 8080"
else
  cd "${WEB_DIR}"
  nohup npx serve . -p 8080 > /tmp/wire-desk.log 2>&1 &
  WIRE_DESK_PID=$!
  echo $WIRE_DESK_PID > /tmp/wire-desk.pid
  sleep 3
  wait_for_service "Wire Desk Frontend" "http://localhost:8080"
fi

echo ""
echo "=========================================="
log_success "All services started successfully!"
echo "=========================================="
echo ""
echo "Service URLs:"
echo "  Wire Desk Frontend:     http://localhost:8080"
echo "  Hermes Bridge API:      http://localhost:8085"
echo "  ARTEX Backend API:      http://localhost:8787"
echo "  ARTEX Traffic Proxy:    http://localhost:8788"
echo "  ARTEX Web Dashboard:    http://localhost:3000"
echo "  PostgreSQL:             localhost:5432"
echo ""
echo "Health Checks:"
echo "  curl http://localhost:8085/api/hermes/status"
echo "  curl http://localhost:8787/api/health"
echo "  curl http://localhost:8788/health"
echo ""
echo "Logs:"
echo "  ARTEX Backend:    tail -f /tmp/artex-backend.log"
echo "  ARTEX Web:        tail -f /tmp/artex-web.log"
echo "  Hermes Bridge:    tail -f /tmp/hermes-bridge.log"
echo "  Wire Desk:        tail -f /tmp/wire-desk.log"
echo ""
echo "To stop all services: ./scripts/stop-services.sh"
EOF
chmod +x /workspace/app/deployment/scripts/start-services.sh