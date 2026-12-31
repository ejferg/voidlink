/**
 * LG webOS 6–26 Environment Detection & Local Desktop Emulation (`?webos=1`)
 *
 * Activates `html.is-webos` and `html.is-tv` synchronously before first paint whenever:
 *  1. Running on LG webOS (`'webOS' in window`, `'PalmSystem' in window`,
 *     `'webOSSystem' in window`, or `/Web0S|webOS/i.test(navigator.userAgent)`)
 *  2. URL query string includes `?webos=1` or `?webos=true` (persisted in sessionStorage
 *     for the active tab session; pass `?webos=0` or `?webos=false` to clear).
 *
 * Strictly Chrome 79+ compatible (webOS 6 through webOS 26).
 */

const EMULATE_STORAGE_KEY = "voidlink_webos_emulate";

function parseWebOsQueryOverride(searchStr) {
  const s = String(searchStr || "");
  if (!s) return null;
  const m = s.match(/[?&]webos=([^&]+)/i);
  if (!m) return null;
  const val = decodeURIComponent(m[1]).trim().toLowerCase();
  if (val === "1" || val === "true") return true;
  if (val === "0" || val === "false") return false;
  return null;
}

export function isNativeWebOsRuntime(win, nav) {
  const w = win !== undefined ? win : typeof window !== "undefined" ? window : null;
  const n = nav !== undefined ? nav : typeof navigator !== "undefined" ? navigator : null;
  return Boolean(
    (w && ("webOS" in w || "PalmSystem" in w || "webOSSystem" in w)) ||
      (n && /Web0S|webOS/i.test(String(n.userAgent || "")))
  );
}

export function detectWebOsMode(win, nav, sessStorage) {
  const w = win !== undefined ? win : typeof window !== "undefined" ? window : null;
  const n = nav !== undefined ? nav : typeof navigator !== "undefined" ? navigator : null;
  const ss =
    sessStorage !== undefined
      ? sessStorage
      : w && typeof w.sessionStorage !== "undefined"
        ? w.sessionStorage
        : null;

  const isNative = isNativeWebOsRuntime(w, n);
  const queryOverride = w && w.location ? parseWebOsQueryOverride(w.location.search) : null;

  if (queryOverride === true) {
    try {
      if (ss) ss.setItem(EMULATE_STORAGE_KEY, "1");
    } catch (_err) {}
    return true;
  }

  if (queryOverride === false) {
    try {
      if (ss) ss.removeItem(EMULATE_STORAGE_KEY);
    } catch (_err) {}
    return isNative;
  }

  let persistedEmulation = false;
  try {
    if (ss && ss.getItem(EMULATE_STORAGE_KEY) === "1") {
      persistedEmulation = true;
    }
  } catch (_err) {}

  let hasHtmlWebOsClass = false;
  try {
    const doc = w && w.document ? w.document : typeof document !== "undefined" ? document : null;
    if (doc && doc.documentElement && doc.documentElement.classList) {
      hasHtmlWebOsClass = doc.documentElement.classList.contains("is-webos");
    }
  } catch (_err) {}

  return isNative || persistedEmulation || hasHtmlWebOsClass;
}

export function applyWebOsModeClass() {
  const active = detectWebOsMode();
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.classList.toggle("is-webos", active);
    document.documentElement.classList.toggle("is-tv", active);
  }
  return active;
}
