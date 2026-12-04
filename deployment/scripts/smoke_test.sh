#!/usr/bin/env bash
# Wire Desk — end-to-end smoke test (spec #232).
set -euo pipefail
BASE_URL="${BASE_URL:-http://localhost:8080}"
EMAIL="smoke_$(date +%s)@wire-desk.test"
PASS="smoke-pass-$(date +%s)-Aa1!"
fail() { echo "SMOKE FAIL: $1" >&2; exit 1; }
req() { curl -sS -o /tmp/wd_body -w '%{http_code}' "$@"; }
echo "== healthz =="
[ "$(req "$BASE_URL/healthz")" = "200" ] || fail "/healthz did not return 200"
echo "== unauthenticated protected route is 401 =="
[ "$(req "$BASE_URL/api/v1/workspaces")" = "401" ] || fail "unauthenticated /api/v1/workspaces was not 401"
echo "== register =="
code="$(req -X POST "$BASE_URL/api/v1/auth/register" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"tenant_name\":\"Smoke\",\"tenant_slug\":\"smoke-$(date +%s)\"}")"
[ "$code" = "200" ] || [ "$code" = "201" ] || fail "register returned $code: $(cat /tmp/wd_body)"
echo "== login =="
code="$(req -X POST "$BASE_URL/api/v1/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}")"
[ "$code" = "200" ] || fail "login returned $code: $(cat /tmp/wd_body)"
TOKEN="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).data.token||"")}catch(e){console.log("")}})' < /tmp/wd_body)"
[ -n "$TOKEN" ] || fail "no token in login response"
echo "== authenticated /api/v1/workspaces =="
[ "$(req "$BASE_URL/api/v1/workspaces" -H "Authorization: Bearer $TOKEN")" = "200" ] || fail "authenticated workspaces not 200"
echo "== invalid API key is 401 =="
[ "$(req "$BASE_URL/api/v1/workspaces" -H "Authorization: Bearer wd_live_invalid")" = "401" ] || fail "invalid api key was not 401"
echo "SMOKE PASS"