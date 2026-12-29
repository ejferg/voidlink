#!/usr/bin/env bash
set -euo pipefail

# VoidLink-Tizen .wgt Packaging Script (Samsung Tizen 6.5–10 TVs)
#
# 1. Builds the strict chrome80 Vite bundle (base: './') into apps/tizen/dist/.
# 2. Verifies config.xml (access origin="*" + Tizen TV privileges) and icon.png
#    exist directly at the dist root.
# 3. Packages apps/tizen/VoidLinkTizen.wgt:
#    - Uses `tizen package -t wgt` automatically if Tizen CLI is on PATH.
#    - Falls back to clean root-level ZIP packaging (zero parent folder, zero
#      .DS_Store / __MACOSX entries) ready for Apps2Samsung ("Custom WGT") or
#      later Tizen CLI signing via scripts/deploy-tvs.sh / scripts/deploy-wgt.sh.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
DIST_DIR="$APP_DIR/dist"
OUT_WGT="$APP_DIR/VoidLinkTizen.wgt"

echo "==> [1/4] Building @voidlink/tizen for Chrome 80 (Tizen 6.5+)..."
if command -v pnpm >/dev/null 2>&1; then
  (cd "$APP_DIR" && pnpm run build)
else
  (cd "$APP_DIR" && npm run build)
fi

echo "==> [2/4] Verifying Tizen widget root files..."
for required in "index.html" "config.xml" "icon.png"; do
  if [[ ! -f "$DIST_DIR/$required" ]]; then
    echo "ERROR: Missing required widget root file: $DIST_DIR/$required" >&2
    exit 1
  fi
done

if ! grep -q '<access origin="\*" subdomains="true"/>' "$DIST_DIR/config.xml"; then
  echo "ERROR: config.xml is missing <access origin=\"*\" subdomains=\"true\"/>" >&2
  exit 1
fi

if ! grep -q 'http://developer.samsung.com/privilege/network.public' "$DIST_DIR/config.xml"; then
  echo "ERROR: dist/config.xml is missing Samsung Product API privilege http://developer.samsung.com/privilege/network.public" >&2
  exit 1
fi

if ! grep -Fq 'src="$WEBAPIS/webapis/webapis.js"' "$DIST_DIR/index.html"; then
  echo "ERROR: dist/index.html is missing literal src=\"\$WEBAPIS/webapis/webapis.js\"" >&2
  exit 1
fi

if grep -q 'type="module"' "$DIST_DIR/index.html"; then
  echo "ERROR: dist/index.html still contains type=\"module\" (unsafe for Tizen file:// origins)" >&2
  exit 1
fi

# Strip any macOS Finder junk before packaging
find "$DIST_DIR" -name ".DS_Store" -delete 2>/dev/null || true

rm -f "$OUT_WGT"

if command -v tizen >/dev/null 2>&1; then
  echo "==> [3/4] Tizen CLI detected — packaging signed VoidLinkTizen.wgt..."
  TMP_PKG_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_PKG_DIR"' EXIT
  tizen package -t wgt -o "$TMP_PKG_DIR" -- "$DIST_DIR"
  BUILT_WGT="$(find "$TMP_PKG_DIR" -maxdepth 1 -name "*.wgt" | head -n 1)"
  if [[ -z "$BUILT_WGT" || ! -f "$BUILT_WGT" ]]; then
    echo "ERROR: tizen package did not produce a .wgt archive." >&2
    exit 1
  fi
  mv "$BUILT_WGT" "$OUT_WGT"
  PACKAGING_MODE="Signed Tizen CLI (tizen package -t wgt)"
else
  echo "==> [3/4] Tizen CLI not found — building Apps2Samsung-ready .wgt archive..."
  if ! command -v zip >/dev/null 2>&1; then
    echo "ERROR: Neither 'tizen' nor 'zip' is installed on PATH." >&2
    exit 1
  fi
  (
    cd "$DIST_DIR"
    zip -r -9 -q "$OUT_WGT" . \
      -x "*.DS_Store" \
      -x "*/.DS_Store" \
      -x "__MACOSX/*" \
      -x "*/__MACOSX/*"
  )
  PACKAGING_MODE="Apps2Samsung / Custom WGT ZIP fallback"
fi

echo "==> [4/4] Verifying VoidLinkTizen.wgt archive layout..."
if command -v unzip >/dev/null 2>&1; then
  unzip -l "$OUT_WGT"
  if unzip -l "$OUT_WGT" | grep -E "(\.DS_Store|__MACOSX)" >/dev/null 2>&1; then
    echo "ERROR: Archive contains forbidden .DS_Store or __MACOSX entries!" >&2
    exit 1
  fi
fi

echo ""
echo "SUCCESS: Packaged $OUT_WGT"
echo "  Mode: $PACKAGING_MODE"
echo "  Size: $(du -h "$OUT_WGT" | awk '{print $1}')"
