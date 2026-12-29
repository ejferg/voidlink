#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

if [[ -n "${1:-}" ]]; then
  WGT_PATH="$1"
elif [[ -f "$REPO_ROOT/apps/tizen/VoidLinkTizen.wgt" ]]; then
  WGT_PATH="$REPO_ROOT/apps/tizen/VoidLinkTizen.wgt"
elif [[ -f "$REPO_ROOT/apps/tizen/dist/VoidLinkTizen.wgt" ]]; then
  WGT_PATH="$REPO_ROOT/apps/tizen/dist/VoidLinkTizen.wgt"
elif [[ -f "$REPO_ROOT/VoidLinkTizen.wgt" ]]; then
  WGT_PATH="$REPO_ROOT/VoidLinkTizen.wgt"
else
  WGT_PATH="$REPO_ROOT/apps/tizen/VoidLinkTizen.wgt"
fi

# Optional space-separated TV IPs to auto-reconnect if not already in `sdb devices`
KNOWN_TV_IPS=(${TV_IPS:-10.0.0.50 10.0.0.25})

if [[ ! -f "$WGT_PATH" ]]; then
  echo "Error: Package '$WGT_PATH' not found. Run 'pnpm build:wgt' first or pass the .wgt path." >&2
  exit 1
fi

WGT_DIR="$(cd "$(dirname "$WGT_PATH")" && pwd)"
WGT_NAME="$(basename "$WGT_PATH")"

# 1. Detect active certificate profile from `tizen security-profiles list`
ACTIVE_PROFILE="${TIZEN_PROFILE:-$(
  tizen security-profiles list | awk '$NF == "O" {sub(/[[:space:]]+O[[:space:]]*$/, ""); print; exit}'
)}"

if [[ -z "$ACTIVE_PROFILE" ]]; then
  echo "Error: No active Tizen security profile found (no 'O' marker in 'tizen security-profiles list')." >&2
  exit 1
fi
echo "==> Active certificate profile: $ACTIVE_PROFILE"

# 2. Ensure TVs are connected via sdb (auto-attempts known IPs if zero devices are online)
ONLINE_COUNT="$(sdb devices | awk '$2 == "device" {count++} END {print count+0}')"
if [[ "$ONLINE_COUNT" -eq 0 ]]; then
  echo "==> No active sdb devices detected; attempting to connect known TVs (${KNOWN_TV_IPS[*]})..."
  for ip in "${KNOWN_TV_IPS[@]}"; do
    sdb connect "${ip}:26101" >/dev/null 2>&1 || true
  done
fi

# Collect both serial (IP:26101) and target name for every online device
DEVICES=()
while IFS= read -r line; do
  [[ -n "$line" ]] && DEVICES+=("$line")
done < <(sdb devices | awk '$2 == "device" {print $1 "|" $3}')

if [[ "${#DEVICES[@]}" -eq 0 ]]; then
  echo "Error: No online Tizen TVs found in 'sdb devices'. Make sure at least one TV is powered ON." >&2
  exit 1
fi

# 3. Re-sign the .wgt with the active certificate profile
echo "==> Signing $WGT_NAME with profile '$ACTIVE_PROFILE'..."
tizen package -t wgt -s "$ACTIVE_PROFILE" -- "$WGT_PATH"

# 4. Install onto every connected TV
FAILED=0
for entry in "${DEVICES[@]}"; do
  SERIAL="${entry%%|*}"
  TARGET="${entry##*|}"
  echo "==> Installing $WGT_NAME onto $TARGET ($SERIAL)..."
  # Using `-t "$TARGET"` as requested (falls back to `-s "$SERIAL"` if two identical TV models collide)
  if ! tizen install -n "$WGT_NAME" -t "$TARGET" -- "$WGT_DIR"; then
    echo "    Retrying $SERIAL by serial..."
    tizen install -n "$WGT_NAME" -s "$SERIAL" -- "$WGT_DIR" || FAILED=$((FAILED + 1))
  fi
done

if [[ "$FAILED" -gt 0 ]]; then
  echo "==> Finished with $FAILED failed install(s)." >&2
  exit 1
fi

echo "==> Successfully deployed $WGT_NAME to ${#DEVICES[@]} TV(s)!"
