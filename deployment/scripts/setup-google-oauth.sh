#!/bin/bash
# Wire Desk - Google OAuth Setup Script
# Configures Google OAuth 2.0 credentials for Wire Desk

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_DIR="${SCRIPT_DIR}/../config"
DEPLOYMENT_DIR="${SCRIPT_DIR}/.."

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

log_info() { echo -e "${BLUE}[INFO]${NC} $*"; }
log_success() { echo -e "${GREEN}[SUCCESS]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*"; }

# Google OAuth credentials (from manifest)
CLIENT_ID="YOUR_GOOGLE_CLIENT_ID"
PROJECT_ID="deep-lore-516214-e8"
CLIENT_SECRET="YOUR_GOOGLE_CLIENT_SECRET"
REDIRECT_URIS=(
  "http://localhost:3000/api/auth/callback/google"
  "http://localhost:8080/api/auth/callback/google"
  "http://localhost:8787/api/auth/callback/google"
)
JAVASCRIPT_ORIGINS=(
  "http://localhost:3000"
  "http://localhost:8080"
  "http://localhost:8787"
)

echo "=========================================="
echo "Wire Desk - Google OAuth Setup"
echo "=========================================="
echo ""

# Check if config directory exists
mkdir -p "${CONFIG_DIR}"

# Create OAuth client config
log_info "Creating Google OAuth client configuration..."
cat > "${CONFIG_DIR}/gcp-oauth-client.json" <<EOF
{
  "web": {
    "client_id": "${CLIENT_ID}",
    "project_id": "${PROJECT_ID}",
    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
    "token_uri": "https://oauth2.googleapis.com/token",
    "auth_provider_x509_cert_url": "https://www.googleapis.com/oauth2/v1/certs",
    "client_secret": "${CLIENT_SECRET}",
    "redirect_uris": [
EOF

for i in "${!REDIRECT_URIS[@]}"; do
  if [ $i -eq $((${#REDIRECT_URIS[@]} - 1)) ]; then
    echo "      \"${REDIRECT_URIS[$i]}\"" >> "${CONFIG_DIR}/gcp-oauth-client.json"
  else
    echo "      \"${REDIRECT_URIS[$i]}\"," >> "${CONFIG_DIR}/gcp-oauth-client.json"
  fi
done

cat >> "${CONFIG_DIR}/gcp-oauth-client.json" <<EOF
    ],
    "javascript_origins": [
EOF

for i in "${!JAVASCRIPT_ORIGINS[@]}"; do
  if [ $i -eq $((${#JAVASCRIPT_ORIGINS[@]} - 1)) ]; then
    echo "      \"${JAVASCRIPT_ORIGINS[$i]}\"" >> "${CONFIG_DIR}/gcp-oauth-client.json"
  else
    echo "      \"${JAVASCRIPT_ORIGINS[$i]}\"," >> "${CONFIG_DIR}/gcp-oauth-client.json"
  fi
done

cat >> "${CONFIG_DIR}/gcp-oauth-client.json" <<EOF
    ]
  }
}
EOF

log_success "Google OAuth client configuration created at ${CONFIG_DIR}/gcp-oauth-client.json"

# Create environment file template
log_info "Creating environment template..."
cat > "${CONFIG_DIR}/.env.template" <<EOF
# Wire Desk Environment Variables
# Copy to .env and fill in your values

# Google OAuth 2.0
GOOGLE_CLIENT_ID=${CLIENT_ID}
GOOGLE_CLIENT_SECRET=${CLIENT_SECRET}
GOOGLE_PROJECT_ID=${PROJECT_ID}
GOOGLE_REDIRECT_URI=http://localhost:8080/api/auth/callback/google

# OpenRouter API (required for AI features)
OPENROUTER_API_KEY=your-openrouter-api-key-here

# ARTEX Configuration
ARTEX_PG_DSN=postgres://artex:artex@localhost:5432/artex?sslmode=disable
ARTEX_SKILL_DIR=/workspace/app/artex/skills

# Hermes Configuration
HERMES_HOME=~/.hermes

# Node Environment
NODE_ENV=development
LOG_LEVEL=info
EOF

log_success "Environment template created at ${CONFIG_DIR}/.env.template"

# Verify Google Cloud Console configuration
echo ""
log_info "Google Cloud Console Configuration Required:"
echo "  1. Go to: https://console.cloud.google.com/apis/credentials"
echo "  2. Select project: ${PROJECT_ID}"
echo "  3. Verify OAuth 2.0 Client ID: ${CLIENT_ID}"
echo "  4. Ensure these redirect URIs are configured:"
for uri in "${REDIRECT_URIS[@]}"; do
  echo "     - ${uri}"
done
echo "  5. Ensure these JavaScript origins are configured:"
for origin in "${JAVASCRIPT_ORIGINS[@]}"; do
  echo "     - ${origin}"
done
echo "  6. Enable required APIs:"
echo "     - Gmail API"
echo "     - Google Drive API"
echo "     - Google Calendar API"
echo "     - People API (Contacts)"
echo "     - Google Sheets API"
echo "     - Google Docs API"
echo "     - Photos Library API"
echo "     - YouTube Data API v3"
echo "     - Cloud Storage API"
echo "     - Cloud Functions API"
echo "     - Cloud Run API"
echo "     - Compute Engine API"
echo "     - Kubernetes Engine API"
echo "     - Pub/Sub API"
echo "     - BigQuery API"
echo "     - Firestore API"
echo "     - Secret Manager API"
echo "     - Identity Toolkit API"

echo ""
log_success "Google OAuth setup complete!"
echo ""
echo "Next steps:"
echo "  1. Copy ${CONFIG_DIR}/.env.template to ${CONFIG_DIR}/.env"
echo "  2. Fill in your OPENROUTER_API_KEY"
echo "  3. Run ./scripts/start-services.sh"
EOF
chmod +x /workspace/app/deployment/scripts/setup-google-oauth.sh