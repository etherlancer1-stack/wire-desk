#!/bin/bash
# Wire Desk - Health Check Script
# Verifies all services are healthy

set -euo pipefail

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${BLUE}[INFO]${NC} $*"; }
log_success() { echo -e "${GREEN}[PASS]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
log_error() { echo -e "${RED}[FAIL]${NC} $*"; }

echo "=========================================="
echo "Wire Desk - Health Check"
echo "=========================================="
echo ""

OVERALL_STATUS=0

check_service() {
  local name=$1
  local url=$2
  local expected_status=${3:-200}
  
  log_info "Checking ${name}..."
  response=$(curl -sf -w "\n%{http_code}" "${url}" 2>/dev/null || echo -e "\n000")
  http_code=$(echo "${response}" | tail -n1)
  body=$(echo "${response}" | head -n-1)
  
  if [ "${http_code}" = "${expected_status}" ]; then
    log_success "${name} - HTTP ${http_code}"
    return 0
  else
    log_error "${name} - HTTP ${http_code} (expected ${expected_status})"
    if [ -n "${body}" ] && [ "${body}" != "000" ]; then
      echo "  Response: ${body}" | head -c 200
      echo ""
    fi
    return 1
  fi
}

check_port() {
  local name=$1
  local port=$2
  
  log_info "Checking ${name} on port ${port}..."
  if lsof -Pi :${port} -sTCP:LISTEN -t >/dev/null 2>&1; then
    log_success "${name} - Port ${port} is listening"
    return 0
  else
    log_error "${name} - Port ${port} is NOT listening"
    return 1
  fi
}

check_command() {
  local name=$1
  local cmd=$2
  
  log_info "Checking ${name}..."
  if eval "${cmd}" >/dev/null 2>&1; then
    log_success "${name}"
    return 0
  else
    log_error "${name}"
    return 1
  fi
}

# Check ports
check_port "Wire Desk Frontend" 8080 || OVERALL_STATUS=1
check_port "Hermes Bridge" 8085 || OVERALL_STATUS=1
check_port "ARTEX Backend" 8787 || OVERALL_STATUS=1
check_port "ARTEX Traffic Proxy" 8788 || OVERALL_STATUS=1
check_port "ARTEX Web Dashboard" 3000 || OVERALL_STATUS=1
check_port "PostgreSQL" 5432 || OVERALL_STATUS=1

echo ""

# Check HTTP endpoints
check_service "Wire Desk Frontend" "http://localhost:8080/" || OVERALL_STATUS=1
check_service "Hermes Bridge" "http://localhost:8085/api/hermes/status" || OVERALL_STATUS=1
check_service "ARTEX Backend" "http://localhost:8787/api/health" || OVERALL_STATUS=1
check_service "ARTEX Traffic Proxy" "http://localhost:8788/health" || OVERALL_STATUS=1
check_service "ARTEX Web Dashboard" "http://localhost:3000" || OVERALL_STATUS=1

echo ""

# Check Hermes Agent
check_command "Hermes CLI" "hermes --version" || OVERALL_STATUS=1
check_command "Hermes Doctor" "hermes doctor" || OVERALL_STATUS=1
check_command "Hermes Skills" "hermes skills list" || OVERALL_STATUS=1

echo ""

# Check ARTEX Skills in Hermes
log_info "Checking ARTEX skills in Hermes..."
ARTEX_SKILLS=("api-recon" "api-security" "bbot-recon" "codeaudit" "patch-diff" "playwright-cli" "rea" "scopesentry" "third-party-code-review")
for skill in "${ARTEX_SKILLS[@]}"; do
  if hermes skill view "${skill}" >/dev/null 2>&1; then
    log_success "ARTEX Skill: ${skill}"
  else
    log_error "ARTEX Skill: ${skill} (not found)"
    OVERALL_STATUS=1
  fi
done

echo ""

# Check Google OAuth config
log_info "Checking Google OAuth configuration..."
if [ -f "${HOME}/.hermes/gcp-oauth-client.json" ] || [ -f "/workspace/app/gcp-oauth-client.json" ] || [ -f "/workspace/app/deployment/config/gcp-oauth-client.json" ]; then
  log_success "Google OAuth client configuration found"
else
  log_warn "Google OAuth client configuration not found in standard locations"
fi

echo ""

# Summary
echo "=========================================="
if [ ${OVERALL_STATUS} -eq 0 ]; then
  log_success "All health checks PASSED"
else
  log_error "Some health checks FAILED"
fi
echo "=========================================="

exit ${OVERALL_STATUS}
EOF
chmod +x /workspace/app/deployment/scripts/health-check.sh