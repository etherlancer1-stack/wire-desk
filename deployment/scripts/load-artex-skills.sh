#!/bin/bash
# Wire Desk - Load ARTEX Skills into Hermes
# Copies ARTEX skills to Hermes skills directory and reloads

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOYMENT_DIR="${SCRIPT_DIR}/.."
ARTEX_DIR="${DEPLOYMENT_DIR}/../artex"
HERMES_DIR="${DEPLOYMENT_DIR}/../hermes-agent"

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
echo "Wire Desk - Load ARTEX Skills into Hermes"
echo "=========================================="
echo ""

ARTEX_SKILLS_DIR="${ARTEX_DIR}/skills"
HERMES_SKILLS_DIR="${HOME}/.hermes/skills"

# Verify ARTEX skills exist
if [ ! -d "${ARTEX_SKILLS_DIR}" ]; then
  log_error "ARTEX skills directory not found at ${ARTEX_SKILLS_DIR}"
  exit 1
fi

# Create Hermes skills directory
mkdir -p "${HERMES_SKILLS_DIR}"

# List ARTEX skills
log_info "ARTEX skills found:"
for skill in "${ARTEX_SKILLS_DIR}"/*/; do
  if [ -d "${skill}" ]; then
    skill_name=$(basename "${skill}")
    if [ -f "${skill}/SKILL.md" ]; then
      description=$(grep -m1 'description:' "${skill}/SKILL.md" | sed 's/description: *"*\([^"]*\)"*.*/\1/')
      echo "  - ${skill_name}: ${description}"
    else
      echo "  - ${skill_name}"
    fi
  fi
done

echo ""

# Copy skills to Hermes
log_info "Copying ARTEX skills to Hermes skills directory..."
for skill in "${ARTEX_SKILLS_DIR}"/*/; do
  if [ -d "${skill}" ]; then
    skill_name=$(basename "${skill}")
    dest="${HERMES_SKILLS_DIR}/${skill_name}"
    
    if [ -d "${dest}" ]; then
      log_info "Updating existing skill: ${skill_name}"
      rm -rf "${dest}"
    else
      log_info "Installing new skill: ${skill_name}"
    fi
    
    cp -r "${skill}" "${dest}"
    log_success "Skill ${skill_name} copied"
  fi
done

# Verify Hermes skills directory
log_info "Hermes skills directory contents:"
ls -la "${HERMES_SKILLS_DIR}/"

# Reload Hermes skills if Hermes is running
if command -v hermes &> /dev/null; then
  log_info "Reloading Hermes skills..."
  cd "${HERMES_DIR}"
  source ./activate
  hermes skills list
  log_success "Hermes skills reloaded"
else
  log_warn "Hermes CLI not found in PATH. Skills will be available on next Hermes start."
fi

echo ""
log_success "ARTEX skills loaded into Hermes!"
echo ""
echo "Available ARTEX skills in Hermes:"
echo "  - api-recon: API reconnaissance and endpoint discovery"
echo "  - api-security: API security testing (auth, JWT, GraphQL, business logic)"
echo "  - bbot-recon: Recursive reconnaissance with program-policy gates"
echo "  - codeaudit: White-box source code audit"
echo "  - patch-diff: CVE patch diffing and root-cause analysis"
echo "  - playwright-cli: Browser automation for security testing"
echo "  - rea: Reverse engineering (ELF, PE, APK, WASM, JS bundles)"
echo "  - scopesentry: ScopeSentry platform operations"
echo "  - third-party-code-review: Dependency supply chain review"
echo ""
echo "Use 'hermes skills list' to verify, or 'hermes skill view <skill-name>' for details"
EOF
chmod +x /workspace/app/deployment/scripts/load-artex-skills.sh