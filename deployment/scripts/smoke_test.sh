#!/usr/bin/env bash
# Wire Desk — end-to-end smoke test (spec #232).
# Hardened: strict mode, input validation, temp-file cleanup via trap, per-request
# timeouts, dependency checks, and no fixed-path collisions.
set -euo pipefail
IFS=$'\n\t'
umask 077
export LC_ALL=C

BASE_URL="${BASE_URL:-http://localhost:8080}"
CURL_MAX_TIME="${CURL_MAX_TIME:-15}"

die() { echo "SMOKE FAIL: $1" >&2; exit 1; }

# ---- preflight -------------------------------------------------------------
command -v curl >/dev/null 2>&1 || die "curl is required but was not found on PATH"
command -v node >/dev/null 2>&1 || die "node is required to parse the login response"

# BASE_URL must be http(s) with no trailing slash and no query/fragment.
case "$BASE_URL" in
  http://*|https://*) ;;
  *) die "BASE_URL must start with http:// or https:// (got: $BASE_URL)" ;;
esac
case "$BASE_URL" in
  *\?*|*'#'*|*/ ) die "BASE_URL must not contain a query, fragment, or trailing slash: $BASE_URL" ;;
esac

BODY="$(mktemp "${TMPDIR:-/tmp}/wd_smoke_body.XXXXXX")"
cleanup() { rm -f -- "$BODY"; }
trap cleanup EXIT INT TERM

STAMP="$(date +%s)"
EMAIL="smoke_${STAMP}@wire-desk.test"
PASS="smoke-pass-${STAMP}-Aa1!"
SLUG="smoke-${STAMP}"

# req <url> [curl args...] -> prints HTTP status code; body goes to $BODY.
req() {
  local url="$1"; shift
  curl -sS --max-time "$CURL_MAX_TIME" -o "$BODY" -w '%{http_code}' "$@" "$url"
}
body() { cat "$BODY" 2>/dev/null || true; }

echo "== healthz =="
[ "$(req "$BASE_URL/healthz")" = "200" ] || die "/healthz did not return 200"

echo "== unauthenticated protected route is 401 =="
[ "$(req "$BASE_URL/api/v1/workspaces")" = "401" ] || die "unauthenticated /api/v1/workspaces was not 401"

echo "== register =="
code="$(req -X POST "$BASE_URL/api/v1/auth/register" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"tenant_name\":\"Smoke\",\"tenant_slug\":\"$SLUG\"}")"
[ "$code" = "200" ] || [ "$code" = "201" ] || die "register returned $code: $(body)"

echo "== login =="
code="$(req -X POST "$BASE_URL/api/v1/auth/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}")"
[ "$code" = "200" ] || die "login returned $code: $(body)"

TOKEN="$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log((JSON.parse(s).data||{}).token||"")}catch(e){console.log("")}})' < "$BODY")"
[ -n "$TOKEN" ] || die "no token in login response"

echo "== authenticated /api/v1/workspaces =="
[ "$(req "$BASE_URL/api/v1/workspaces" -H "Authorization: Bearer $TOKEN")" = "200" ] || die "authenticated workspaces not 200"

echo "== invalid API key is 401 =="
[ "$(req "$BASE_URL/api/v1/workspaces" -H "Authorization: Bearer wd_live_invalid")" = "401" ] || die "invalid api key was not 401"

echo "SMOKE PASS"