#!/usr/bin/env bash
#
# clone-repos.sh — full-depth clone of the Wire Desk reference repository set.
#
# Reads a manifest (one repo URL per line), clones each at FULL depth (no --depth)
# into a destination directory. Resumable: re-running skips completed clones and
# retries failed or incomplete ones. Safe to interrupt and restart.
#
# Usage:
#   ./clone-repos.sh                     # full clone, 4 parallel jobs
#   JOBS=8 ./clone-repos.sh              # more parallelism
#   DEST=/data/repos ./clone-repos.sh    # custom destination
#   MANIFEST=/path/to/repos.txt ./...    # custom manifest
#   SHALLOW=1 ./clone-repos.sh           # --depth 1 (NOT full depth; for quick tests)
#   MIRROR=1 ./clone-repos.sh            # bare mirror clones (--mirror)
#   RETRIES=5 ./clone-repos.sh           # per-repo retry count (default 3)
#
# Environment:
#   DEST      destination directory        (default: <cwd>/repos)
#   MANIFEST  manifest file path           (default: ../config/repos.manifest, relative to this script)
#   JOBS      parallel clone jobs          (default: 4)
#   RETRIES   attempts per repository      (default: 3)
#   SHALLOW   1 => git clone --depth 1     (default: 0, full depth)
#   MIRROR    1 => git clone --mirror       (default: 0)
#   LOG_DIR   per-repo log directory       (default: <DEST>/.logs)
#
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${DEST:-$(pwd)/repos}"
MANIFEST="${MANIFEST:-${SCRIPT_DIR}/../config/repos.manifest}"
JOBS="${JOBS:-4}"
RETRIES="${RETRIES:-3}"
SHALLOW="${SHALLOW:-0}"
MIRROR="${MIRROR:-0}"
LOG_DIR="${LOG_DIR:-${DEST}/.logs}"

# Never block on credential prompts; fail fast instead.
export GIT_TERMINAL_PROMPT=0
export GIT_ASKPASS=/bin/true

if [ ! -f "$MANIFEST" ]; then
  echo "error: manifest not found: $MANIFEST" >&2
  exit 2
fi
if ! command -v git >/dev/null 2>&1; then
  echo "error: git is required but was not found on PATH" >&2
  exit 2
fi

mkdir -p "$DEST" "$LOG_DIR"
RESULTS="$LOG_DIR/results.txt"
: > "$RESULTS"

clone_one() {
  local url="$1"
  local name dir log attempt args
  name="$(basename "$url" .git)"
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
    rm -rf "$dir"
    : > "$log"
    if git "${args[@]}" "$url" "$dir" >>"$log" 2>&1; then
      echo "OK   $name"
      return 0
    fi
    echo "retry $attempt failed for $name" >>"$log"
    attempt=$((attempt + 1))
  done
  echo "FAIL $name (see $log)"
  return 1
}
export -f clone_one
export DEST LOG_DIR RETRIES SHALLOW MIRROR

# De-duplicate URLs while preserving order, drop comments/blank lines.
mapfile -t urls < <(grep -vE '^[[:space:]]*(#|$)' "$MANIFEST" | awk '!seen[$0]++')
total=${#urls[@]}
if [ "$total" -eq 0 ]; then
  echo "error: no repositories listed in $MANIFEST" >&2
  exit 2
fi

echo "Cloning $total repositories (full-depth) into $DEST"
echo "  jobs=$JOBS retries=$RETRIES shallow=$SHALLOW mirror=$MIRROR"
echo

printf '%s\n' "${urls[@]}" \
  | xargs -P "$JOBS" -I{} bash -c 'clone_one "$@"' _ {} \
  | tee -a "$RESULTS"

ok=$(grep -c '^OK'   "$RESULTS" || true)
skip=$(grep -c '^SKIP' "$RESULTS" || true)
fail=$(grep -c '^FAIL' "$RESULTS" || true)

echo
echo "==================== SUMMARY ===================="
echo "total=$total  ok=$ok  skipped=$skip  failed=$fail"
if [ "$fail" -gt 0 ]; then
  echo "Failed repositories:"
  grep '^FAIL' "$RESULTS" | sed 's/^FAIL /  - /'
  echo "Re-run to retry only the failed ones (completed clones are skipped)."
  exit 1
fi
echo "All repositories cloned successfully."