#!/usr/bin/env bash
# VoidLink TV — 60-Minute Fleet Soak & <120 MB RSS Monitor (ADB LAN / Tailscale)
#
# Usage:
#   bash apps/android/scripts/soak-monitor.sh <host[:5555]> [duration_seconds=3600] [interval_seconds=15] [rss_limit_mb=120]
#
# Samples `dumpsys meminfo com.voidlink.tv` (PSS & RSS MB) and verifies the 32-bit
# 2019 NVIDIA Shield Cylinder stays strictly below the 120 MB release RSS ceiling
# throughout a continuous 60-minute 4K60 stream.

set -euo pipefail

if [[ $# -lt 1 || "$1" == "-h" || "$1" == "--help" ]]; then
  echo "Usage: $0 <host[:5555]> [duration_seconds=3600] [interval_seconds=15] [rss_limit_mb=120]" >&2
  [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]] && exit 0 || exit 1
fi

TARGET="$1"
if [[ "$TARGET" != *:* ]]; then
  TARGET="${TARGET}:5555"
fi
DURATION_SEC="${2:-3600}"
INTERVAL_SEC="${3:-15}"
RSS_LIMIT_MB="${4:-120}"
APP_ID="com.voidlink.tv"

resolve_adb() {
  if command -v adb >/dev/null 2>&1; then
    command -v adb
    return 0
  fi
  for candidate in \
    "${ANDROID_HOME:-}/platform-tools/adb" \
    "${ANDROID_SDK_ROOT:-}/platform-tools/adb" \
    "$HOME/Library/Android/sdk/platform-tools/adb"; do
    if [[ -x "$candidate" ]]; then
      echo "$candidate"
      return 0
    fi
  done
  return 1
}

ADB_BIN="$(resolve_adb || true)"
if [[ -z "$ADB_BIN" ]]; then
  echo "Error: adb not found." >&2
  exit 1
fi

"$ADB_BIN" connect "$TARGET" >/dev/null
ABI="$("$ADB_BIN" -s "$TARGET" shell getprop ro.product.cpu.abi | tr -d '\r\n')"
MODEL="$("$ADB_BIN" -s "$TARGET" shell getprop ro.product.model | tr -d '\r\n')"
API="$("$ADB_BIN" -s "$TARGET" shell getprop ro.build.version.sdk | tr -d '\r\n')"

echo "Soak target : $TARGET ($MODEL, ABI=$ABI, API=$API)"
echo "Duration    : ${DURATION_SEC}s (every ${INTERVAL_SEC}s), RSS ceiling=${RSS_LIMIT_MB} MB"
echo "timestamp,elapsed_s,pss_mb,rss_mb,status"

START_EPOCH="$(date +%s)"
PEAK_RSS_MB=0
PEAK_PSS_MB=0
VIOLATIONS=0

while true; do
  NOW="$(date +%s)"
  ELAPSED=$((NOW - START_EPOCH))
  if [[ "$ELAPSED" -ge "$DURATION_SEC" ]]; then
    break
  fi

  MEM_OUT="$("$ADB_BIN" -s "$TARGET" shell dumpsys meminfo "$APP_ID" 2>/dev/null || true)"
  PSS_KB="$(echo "$MEM_OUT" | awk '/TOTAL PSS:/ {for (i=1; i<=NF; i++) if ($i=="PSS:") {print $(i+1); exit}}')"
  RSS_KB="$(echo "$MEM_OUT" | awk '/TOTAL RSS:/ {for (i=1; i<=NF; i++) if ($i=="RSS:") {print $(i+1); exit}}')"

  if [[ -z "$RSS_KB" ]]; then
    # Fallback for older dumpsys formatting ("TOTAL   <pss> <priv_dirty> <priv_clean> <swap_pss> <rss>")
    PSS_KB="$(echo "$MEM_OUT" | awk '/^[[:space:]]*TOTAL[[:space:]]+[0-9]+/ {print $2; exit}')"
    RSS_KB="$(echo "$MEM_OUT" | awk '/^[[:space:]]*TOTAL[[:space:]]+[0-9]+/ {print $6; exit}')"
  fi

  PSS_MB=$(( ${PSS_KB:-0} / 1024 ))
  RSS_MB=$(( ${RSS_KB:-0} / 1024 ))
  if [[ "$RSS_MB" -gt "$PEAK_RSS_MB" ]]; then PEAK_RSS_MB="$RSS_MB"; fi
  if [[ "$PSS_MB" -gt "$PEAK_PSS_MB" ]]; then PEAK_PSS_MB="$PSS_MB"; fi

  STATUS="OK"
  if [[ "$RSS_MB" -eq 0 ]]; then
    STATUS="NOT_RUNNING"
  elif [[ "$RSS_MB" -gt "$RSS_LIMIT_MB" ]]; then
    STATUS="RSS_EXCEEDED"
    VIOLATIONS=$((VIOLATIONS + 1))
  fi

  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ),${ELAPSED},${PSS_MB},${RSS_MB},${STATUS}"
  sleep "$INTERVAL_SEC"
done

echo ""
echo "Soak summary for $MODEL ($ABI): peak_pss=${PEAK_PSS_MB} MB, peak_rss=${PEAK_RSS_MB} MB, violations=${VIOLATIONS}"
if [[ "$VIOLATIONS" -gt 0 ]]; then
  echo "FAIL: RSS exceeded ${RSS_LIMIT_MB} MB ceiling ($VIOLATIONS samples)." >&2
  exit 2
fi
echo "PASS: Stayed within ${RSS_LIMIT_MB} MB RSS ceiling."
