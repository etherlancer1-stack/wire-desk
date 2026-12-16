# Mock provider test script
# Usage: bash mock-provider-test.sh
# Requires mock-provider.mjs running on port 9999

curl -s http://127.0.0.1:9999/v1/models
echo ""
curl -s http://127.0.0.1:9999/v1/chat/completions -H 'Content-Type: application/json' -d '{"messages":[{"role":"user","content":"hi"}]}'
echo ""
