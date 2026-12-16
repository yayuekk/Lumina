#!/usr/bin/env bash
set -euo pipefail

INTERVAL_DAYS=7
MAX_GIB=8
FORCE=0
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: cargo-cleanup.sh [options]

Periodically run `cargo clean` for the current Rust repository.

Options:
  --interval-days N   Days between cleanups (default: 7)
  --max-gib N         Clean immediately when target exceeds N GiB (default: 8)
  --force             Run cargo clean regardless of interval/size
  --dry-run           Report whether cleanup is due without deleting anything
  -h, --help          Show this help

State is stored in .git/cargo-cleanup.last when available.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --interval-days)
      INTERVAL_DAYS="${2:?missing value for --interval-days}"
      shift 2
      ;;
    --max-gib)
      MAX_GIB="${2:?missing value for --max-gib}"
      shift 2
      ;;
    --force)
      FORCE=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$REPO_ROOT"

if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo is not available in PATH." >&2
  exit 1
fi

if ! command -v du >/dev/null 2>&1 || ! command -v awk >/dev/null 2>&1; then
  echo "du and awk are required by this script." >&2
  exit 1
fi

METADATA="$(cargo metadata --no-deps --format-version 1 2>/dev/null)" || {
  echo "cargo metadata failed; run this script from the Rust repository root." >&2
  exit 1
}

TARGET_DIR="$(printf '%s' "$METADATA" | sed -n 's/.*"target_directory":"\([^"]*\)".*/\1/p' | head -n 1)"
if [[ -z "$TARGET_DIR" ]]; then
  echo "Could not resolve Cargo target_directory." >&2
  exit 1
fi

size_bytes() {
  if [[ -d "$1" ]]; then
    du -sk "$1" | awk '{ printf "%.0f", $1 * 1024 }'
  else
    echo 0
  fi
}

format_gib() {
  awk -v b="$1" 'BEGIN { printf "%.2f GiB", b / 1073741824 }'
}

format_epoch() {
  local epoch="$1"
  if date -u -d "@$epoch" +"%Y" >/dev/null 2>&1; then
    date -u -d "@$epoch" "+%Y-%m-%d %H:%M UTC"
  elif date -u -r "$epoch" "+%Y-%m-%d %H:%M UTC" >/dev/null 2>&1; then
    date -u -r "$epoch" "+%Y-%m-%d %H:%M UTC"
  else
    printf '%s (epoch)' "$epoch"
  fi
}

TARGET_SIZE="$(size_bytes "$TARGET_DIR")"
NOW="$(date +%s)"

if [[ -d "$REPO_ROOT/.git" ]]; then
  STATE_FILE="$REPO_ROOT/.git/cargo-cleanup.last"
else
  STATE_FILE="$REPO_ROOT/.cargo-cleanup.last"
fi

DUE=1
REASON="no previous cleanup record"

if [[ -f "$STATE_FILE" ]]; then
  LAST="$(tr -d '[:space:]' < "$STATE_FILE" || true)"
  if [[ "$LAST" =~ ^[0-9]+$ ]]; then
    AGE_SECONDS=$(( NOW - LAST ))
    if (( AGE_SECONDS < 0 )); then AGE_SECONDS=0; fi
    AGE_DAYS="$(awk -v s="$AGE_SECONDS" 'BEGIN { printf "%.1f", s / 86400 }')"
    if (( AGE_SECONDS >= INTERVAL_DAYS * 86400 )); then
      DUE=1
      REASON="interval elapsed (${AGE_DAYS} days >= ${INTERVAL_DAYS} days)"
    else
      DUE=0
      REASON="interval not elapsed (${AGE_DAYS} / ${INTERVAL_DAYS} days)"
    fi
  else
    DUE=1
    REASON="cleanup state file was unreadable"
  fi
fi

MAX_BYTES="$(awk -v g="$MAX_GIB" 'BEGIN { printf "%.0f", g * 1073741824 }')"
if awk -v a="$TARGET_SIZE" -v b="$MAX_BYTES" 'BEGIN { exit !(a >= b) }'; then
  DUE=1
  REASON="target size $(format_gib "$TARGET_SIZE") is at or above ${MAX_GIB} GiB"
fi

if (( FORCE == 1 )); then
  DUE=1
  REASON="forced cleanup"
fi

NEXT_EPOCH=$(( NOW + INTERVAL_DAYS * 86400 ))
NEXT_TEXT="$(format_epoch "$NEXT_EPOCH")"

if (( DUE == 0 )); then
  echo "NOT DUE: $REASON; target=$(format_gib "$TARGET_SIZE"); target_dir=$TARGET_DIR; next_eligible=$NEXT_TEXT"
  exit 0
fi

echo "DUE: $REASON; target=$(format_gib "$TARGET_SIZE"); target_dir=$TARGET_DIR"
if (( DRY_RUN == 1 )); then
  echo "DRY RUN: cargo clean was not executed."
  exit 0
fi

cargo clean
STATE_DIR="$(dirname "$STATE_FILE")"
mkdir -p "$STATE_DIR"
date +%s > "$STATE_FILE"

AFTER_SIZE="$(size_bytes "$TARGET_DIR")"
AFTER_NOW="$(date +%s)"
AFTER_NEXT="$(format_epoch "$(( AFTER_NOW + INTERVAL_DAYS * 86400 ))")"
echo "CLEANED: $REASON; target=$(format_gib "$TARGET_SIZE") -> $(format_gib "$AFTER_SIZE"); state=$STATE_FILE; next_eligible=$AFTER_NEXT"

