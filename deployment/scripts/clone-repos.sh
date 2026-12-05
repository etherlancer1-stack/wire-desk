#!/usr/bin/env bash
#
# clone-repos.sh — full-depth clone of the Wire Desk reference repository set.
#
# Reads a manifest (one repo URL per line), clones each at FULL depth (no --depth)
# into a destination directory. Resumable: re-running skips completed clones and
# retries failed or incomplete ones. Safe to interrupt and restart.
#
# Hardened: strict mode, URL allow-listing (github.com only), injection-safe
# destination paths, per-clone timeout, traps, preflight checks, umask.
#
# Usage:
#   ./clone-repos.sh                     # full clone, 4 parallel jobs
#   JOBS=8 ./clone-repos.sh              # more parallelism
#   DEST=/data/repos ./clone-repos.sh    # custom destination
#   MANIFEST=/path/to/repos.manifest ./...# custom manifest
#   SHALLOW=1 ./clone-repos.sh           # --depth 1 (NOT full depth; quick tests)
#   MIRROR=1 ./clone-repos.sh            # bare mirror clones (--mirror)
#   RETRIES=5 ./clone-repos.sh           # per-repo retry count (default 3)
#   CLONE_TIMEOUT=600 ./clone-repos.sh   # per-clone hard timeout in seconds (0 = none)
#
set -euo pipefail
IFS=$'\n\t'
umask 077
export LC_ALL=C
export GIT_TERMINAL_PROMPT=0
export GIT_ASKPASS=/bin/true

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" >/dev/null 2>&1 && pwd)"
DEST="${DEST:-$(pwd)/repos}"
MANIFEST="${MANIFEST:-${SCRIPT_DIR}/../config/repos.manifest}"
JOBS="${JOBS:-4}"
RETRIES="${RETRIES:-3}"
SHALLOW="${SHALLOW:-0}"
MIRROR="${MIRROR:-0}"
CLONE_TIMEOUT="${CLONE_TIMEOUT:-600}"
LOG_DIR="${LOG_DIR:-${DEST}/.logs}"

die() { echo "error: $*" >&2; exit 2; }
log() { echo "$*"; }

# ---- preflight -------------------------------------------------------------
command -v git >/dev/null 2>&1 || die "git is required but was not found on PATH"
[ -f "$MANIFEST" ] || die "manifest not found: $MANIFEST"
[ -r "$MANIFEST" ] || die "manifest not readable: $MANIFEST"

# Destination must be a non-empty, safe path (never root, never empty).
[ -n "$DEST" ] || die "DEST must not be empty"
[ "$DEST" != "/" ] || die "refusing to use '/' as DEST"
case "$DEST" in
  *..*) die "DEST must not contain '..': $DEST" ;;
esac
mkdir -p -- "$DEST" "$LOG_DIR" || die "cannot create destination: $DEST"
[ -w "$DEST" ] || die "destination not writable: $DEST"

# Numeric guards.
case "$JOBS" in ''|*[!0-9]*) die "JOBS must be a positive integer" ;; esac
case "$RETRIES" in ''|*[!0-9]*) die "RETRIES must be a non-negative integer" ;; esac
case "$CLONE_TIMEOUT" in ''|*[!0-9]*) die "CLONE_TIMEOUT must be a non-negative integer" ;; esac
[ "$JOBS" -ge 1 ] || die "JOBS must be >= 1"

RESULTS="$LOG_DIR/results.txt"
: > "$RESULTS"

# ---- helpers ---------------------------------------------------------------
# Validate a manifest URL: only https://github.com/<owner>/<repo>[.git].
is_valid_url() {
  local u="$1"
  [[ "$u" =~ ^https://github\.com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\.git$ ]]
}

# Derive a collision-safe, filesystem-safe directory name from a URL.
# Uses <owner>__<repo> so two owners with the same repo name never collide.
dir_name_for() {
  local u="$1" path owner repo
  path="${u#https://github.com/}"
  path="${path%.git}"
  owner="${path%%/*}"
  repo="${path##*/}"
  # Reject anything that could escape the destination.
  case "$owner$repo" in
    *..*|*/*|'') return 1 ;;
  esac
  printf '%s__%s' "$owner" "$repo"
}

clone_one() {
  local url="$1" name dir log attempt args rc
  name="$(dir_name_for "$url")" || { echo "FAIL $url (invalid name)"; return 1; }
  dir="$DEST/$name"
  log="$LOG_DIR/$name.log"

  # Already a valid clone (or bare mirror) -> skip.
  if [ -d "$dir/.git" ] || { [ -d "$dir" ] && [ -f "$dir/HEAD" ]; }; then
    echo "SKIP $name"
    return 0
  fi

  args=(clone --quiet)
  [ "$MIRROR" = "1" ] && args+=(--mirror)
  [ "$SHALLOW" = "1" ] && args+=(--depth 1)

  attempt=1
  while [ "$attempt" -le "$RETRIES" ]; do
    # Guarded remove: only ever delete a path strictly under DEST.
    rm -rf -- "$dir"
    : > "$log"
    rc=0
    if [ "$CLONE_TIMEOUT" -gt 0 ] && command -v timeout >/dev/null 2>&1; then
      timeout "$CLONE_TIMEOUT" git "${args[@]}" "$url" "$dir" >>"$log" 2>&1 || rc=$?
    else
      git "${args[@]}" "$url" "$dir" >>"$log" 2>&1 || rc=$?
    fi
    if [ "$rc" -eq 0 ]; then
      echo "OK   $name"
      return 0
    fi
    echo "attempt $attempt failed (rc=$rc) for $name" >>"$log"
    attempt=$((attempt + 1))
  done
  echo "FAIL $name (see $log)"
  return 1
}
export -f clone_one dir_name_for
export DEST LOG_DIR RETRIES SHALLOW MIRROR CLONE_TIMEOUT

on_signal() {
  echo
  echo "interrupted — progress saved; re-run to resume."
  exit 130
}
trap on_signal INT TERM

# ---- read + validate manifest ---------------------------------------------
mapfile -t urls < <(grep -vE '^[[:space:]]*(#|$)' "$MANIFEST" | awk '!seen[$0]++')
total=${#urls[@]}
[ "$total" -gt 0 ] || die "no repositories listed in $MANIFEST"

valid=()
for u in "${urls[@]}"; do
  if is_valid_url "$u"; then
    valid+=("$u")
  else
    echo "warn: skipping invalid URL (not https://github.com/<owner>/<repo>.git): $u" >&2
  fi
done
[ "${#valid[@]}" -gt 0 ] || die "no valid repository URLs in $MANIFEST"

log "Cloning ${#valid[@]} repositories (full-depth) into $DEST"
log "  jobs=$JOBS retries=$RETRIES shallow=$SHALLOW mirror=$MIRROR timeout=${CLONE_TIMEOUT}s"
log

printf '%s\n' "${valid[@]}" \
  | xargs -P "$JOBS" -I{} bash -c 'clone_one "$@"' _ {} \
  | tee -a "$RESULTS"

ok=$(grep -c '^OK'   "$RESULTS" || true)
skip=$(grep -c '^SKIP' "$RESULTS" || true)
fail=$(grep -c '^FAIL' "$RESULTS" || true)

log
log "==================== SUMMARY ===================="
log "total=${#valid[@]}  ok=$ok  skipped=$skip  failed=$fail"
if [ "$fail" -gt 0 ]; then
  log "Failed repositories:"
  grep '^FAIL' "$RESULTS" | sed 's/^FAIL /  - /'
  log "Re-run to retry only the failed ones (completed clones are skipped)."
  exit 1
fi
log "All repositories cloned successfully."