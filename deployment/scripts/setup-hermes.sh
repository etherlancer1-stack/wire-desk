#!/bin/bash
# Wire Desk - Hermes Agent Setup Script
# Installs and configures Hermes Agent (NousResearch)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOYMENT_DIR="${SCRIPT_DIR}/.."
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
echo "Wire Desk - Hermes Agent Setup"
echo "=========================================="
echo ""

# Check if Hermes directory exists
if [ ! -d "${HERMES_DIR}" ]; then
  log_info "Cloning Hermes Agent repository..."
  git clone https://github.com/NousResearch/hermes-agent.git "${HERMES_DIR}"
  log_success "Hermes Agent cloned"
else
  log_info "Hermes Agent directory exists, updating..."
  cd "${HERMES_DIR}" && git pull
fi

cd "${HERMES_DIR}"

# Install system dependencies
log_info "Installing system dependencies..."
apt-get update && apt-get install -y \
  python3.14 \
  python3.14-venv \
  nodejs \
  npm \
  curl \
  git \
  ripgrep \
  ffmpeg \
  2>/dev/null || log_warn "Some packages may already be installed"

# Install uv (Python package manager)
log_info "Installing uv..."
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"

# Install pnpm
log_info "Installing pnpm..."
npm install -g pnpm

# Install Chromium for browser automation
log_info "Installing Chromium..."
if command -v chromium-browser &> /dev/null; then
  log_success "Chromium already installed"
else
  apt-get install -y chromium-browser 2>/dev/null || log_warn "Chromium installation may require manual setup"
fi

# Run Hermes setup
log_info "Running Hermes PM install..."
source ./activate
hermes pm install

# Verify installation
log_info "Verifying Hermes installation..."
hermes doctor

# Copy ARTEX skills to Hermes
log_info "Copying ARTEX skills to Hermes..."
ARTEX_SKILLS_DIR="${DEPLOYMENT_DIR}/../artex/skills"
HERMES_SKILLS_DIR="${HOME}/.hermes/skills"

if [ -d "${ARTEX_SKILLS_DIR}" ]; then
  mkdir -p "${HERMES_SKILLS_DIR}"
  cp -r "${ARTEX_SKILLS_DIR}"/* "${HERMES_SKILLS_DIR}/"
  log_success "ARTEX skills copied to Hermes"
else
  log_warn "ARTEX skills directory not found at ${ARTEX_SKILLS_DIR}"
fi

# List skills
log_info "Listing installed skills..."
hermes skills list

echo ""
log_success "Hermes Agent setup complete!"
echo ""
echo "Next steps:"
echo "  1. Set OPENROUTER_API_KEY in your environment"
echo "  2. Run 'hermes' to start the CLI"
echo "  3. Run 'hermes skills list' to verify ARTEX skills are loaded"
EOF
chmod +x /workspace/app/deployment/scripts/setup-hermes.sh