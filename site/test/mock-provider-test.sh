#!/bin/bash
# Start mock provider: node site/test/mock-provider.mjs
# Start wrangler dev with AI_BASE_URL etc. in wrangler.jsonc vars
# Then run this script.

BASE="http://127.0.0.1:8799"
ORIGIN="http://localhost:8787"

echo "=== Chat ==="
curl -s -X POST "$BASE/api/v1/ai/chat" -H "Content-Type: application/json" -H "Origin: $ORIGIN" -d '{"message":"Hello"}' | python3 -c "import sys,json; d=json.load(sys.stdin); print('reply:', d['data']['reply']['content']); print('provider:', d['data']['provider']); print('mode:', d['data']['mode'])"

echo "=== Media ==="
curl -s -X POST "$BASE/api/v1/media/jobs" -H "Content-Type: application/json" -H "Origin: $ORIGIN" -d '{"prompt":"a test image","kind":"image","aspect":"1:1"}' | python3 -c "import sys,json; d=json.load(sys.stdin); print('mode:', d['data']['mode']); print('note:', d['data']['note'])"

echo "=== Code Review ==="
curl -s -X POST "$BASE/api/v1/code-review" -H "Content-Type: application/json" -H "Origin: $ORIGIN" -d '{"code":"var x = eval(\"1+1\");","language":"JavaScript"}' | python3 -c "import sys,json; d=json.load(sys.stdin); print('issues:', len(d['data']['issues']))"

echo "=== Tools (base64) ==="
curl -s -X POST "$BASE/api/v1/tools/run" -H "Content-Type: application/json" -H "Origin: $ORIGIN" -d '{"action":"base64-encode","text":"Hello"}' | python3 -c "import sys,json; d=json.load(sys.stdin); print('result:', d['data']['result'])"