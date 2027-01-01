#!/usr/bin/env bash
# VoidLink TV — LAN & Tailscale ADB (:5555) ABI-Aware APK Deployer
#
# Usage:
#   bash apps/android/scripts/deploy-adb.sh [--release|--debug] [--launch] <host[:port]> [...]
#   ANDROID_TV_TARGETS="10.0.0.21 100.88.12.50" bash apps/android/scripts/deploy-adb.sh --release --launch
#
# Auto-detects each device's primary ABI (`arm64-v8a` vs `armeabi-v7a`) over ADB
# and pushes the matching split APK (2015 Shield Pro / Google TV Streamer 4K vs
# 2019 Shield Cylinder). Contains zero hardcoded device IPs or signing secrets.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ANDROID_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
APP_ID="com.voidlink.tv"
MAIN_ACTIVITY="${APP_ID}/.MainActivity"

VARIANT="debug"
LAUNCH_AFTER_INSTALL=0
TARGETS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --release)
      VARIANT="release"
      shift
      ;;
    --debug)
      VARIANT="debug"
      shift
      ;;
    --launch)
      LAUNCH_AFTER_INSTALL=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--release|--debug] [--launch] <host[:5555]> [...]"
      echo "Or set ANDROID_TV_TARGETS='10.0.0.21 100.x.y.z' in the environment."
      exit 0
      ;;
    *)
      TARGETS+=("$1")
      shift
      ;;
  esac
done

if [[ ${#TARGETS[@]} -eq 0 && -n "${ANDROID_TV_TARGETS:-}" ]]; then
  read -r -a TARGETS <<< "$ANDROID_TV_TARGETS"
fi

if [[ ${#TARGETS[@]} -eq 0 ]]; then
  echo "Error: No ADB target hosts provided. Pass <host[:5555]> args or set ANDROID_TV_TARGETS." >&2
  exit 1
fi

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
  echo "Error: adb not found in PATH or ANDROID_HOME/platform-tools." >&2
  exit 1
fi

apk_for_abi() {
  local abi="$1"
  local dir="$ANDROID_DIR/app-tv/build/outputs/apk/$VARIANT"
  local signed="$dir/app-tv-${abi}-${VARIANT}.apk"
  local unsigned="$dir/app-tv-${abi}-${VARIANT}-unsigned.apk"
  if [[ -f "$signed" ]]; then
    echo "$signed"
    return 0
  fi
  if [[ -f "$unsigned" ]]; then
    echo "$unsigned"
    return 0
  fi
  return 1
}

echo "Using ADB: $ADB_BIN (variant: $VARIANT)"

for raw_target in "${TARGETS[@]}"; do
  target="$raw_target"
  if [[ "$target" != *:* ]]; then
    target="${target}:5555"
  fi

  echo ""
  echo "==> Connecting to $target ..."
  "$ADB_BIN" connect "$target"

  abi="$("$ADB_BIN" -s "$target" shell getprop ro.product.cpu.abi | tr -d '\r\n')"
  model="$("$ADB_BIN" -s "$target" shell getprop ro.product.model | tr -d '\r\n')"
  sdk="$("$ADB_BIN" -s "$target" shell getprop ro.build.version.sdk | tr -d '\r\n')"
  echo "    Device: ${model:-unknown} (API ${sdk:-?}, ABI ${abi:-?})"

  case "$abi" in
    arm64-v8a|armeabi-v7a) ;;
    *)
      echo "    Error: Unsupported device ABI '$abi' on $target (expected arm64-v8a or armeabi-v7a)." >&2
      exit 1
      ;;
  esac

  apk_path="$(apk_for_abi "$abi" || true)"
  if [[ -z "$apk_path" ]]; then
    if [[ "$VARIANT" == "release" ]]; then
      gradle_task="assembleRelease"
    else
      gradle_task="assembleDebug"
    fi
    echo "    Error: Missing $VARIANT APK for $abi under $ANDROID_DIR/app-tv/build/outputs/apk/$VARIANT" >&2
    echo "    Run: (cd apps/android && ./gradlew :app-tv:${gradle_task})" >&2
    exit 1
  fi

  if [[ "$apk_path" == *-unsigned.apk ]]; then
    echo "    Error: $apk_path is unsigned. Export VOIDLINK_ANDROID_KEYSTORE* env vars before assembleRelease, or pass --debug." >&2
    exit 1
  fi

  echo "    Installing $(basename "$apk_path") ..."
  "$ADB_BIN" -s "$target" install -r "$apk_path"

  if [[ "$LAUNCH_AFTER_INSTALL" -eq 1 ]]; then
    echo "    Launching $MAIN_ACTIVITY ..."
    "$ADB_BIN" -s "$target" shell am start -n "$MAIN_ACTIVITY"
  fi
  echo "    Done: $target"
done
