/**
 * Samsung Tizen TV Environment Detection & Local Mac Emulation (`?tizen=1`)
 *
 * Activates `html.is-tizen` immediately before first paint whenever:
 *  1. Running on a Samsung Tizen TV (`'tizen' in window` or `/Tizen/i.test(navigator.userAgent)`)
 *  2. URL query string includes `?tizen=1` or `?tizen=true` (persisted in sessionStorage
 *     for the active tab session; pass `?tizen=0` or `?tizen=false` to clear).
 *
 * Strictly Chrome 80+ compatible.
 */

const EMULATE_STORAGE_KEY = "voidlink_tizen_emulate";

function parseTizenQueryOverride(searchStr) {
  const s = String(searchStr || "");
  if (!s) return null;
  const m = s.match(/[?&]tizen=([^&]+)/i);
  if (!m) return null;
  const val = decodeURIComponent(m[1]).trim().toLowerCase();
  if (val === "1" || val === "true") return true;
  if (val === "0" || val === "false") return false;
  return null;
}

export function detectTizenMode(win, nav, sessStorage) {
  const w = win !== undefined ? win : typeof window !== "undefined" ? window : null;
  const n = nav !== undefined ? nav : typeof navigator !== "undefined" ? navigator : null;
  const ss =
    sessStorage !== undefined
      ? sessStorage
      : w && typeof w.sessionStorage !== "undefined"
        ? w.sessionStorage
        : null;

  const isNativeTizen = Boolean(
    (w && "tizen" in w) ||
      (n && /Tizen/i.test(String(n.userAgent || "")))
  );

  const queryOverride = w && w.location ? parseTizenQueryOverride(w.location.search) : null;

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
    return isNativeTizen;
  }

  let persistedEmulation = false;
  try {
    if (ss && ss.getItem(EMULATE_STORAGE_KEY) === "1") {
      persistedEmulation = true;
    }
  } catch (_err) {}

  let hasHtmlTizenClass = false;
  try {
    const doc = w && w.document ? w.document : typeof document !== "undefined" ? document : null;
    if (doc && doc.documentElement && doc.documentElement.classList) {
      hasHtmlTizenClass = doc.documentElement.classList.contains("is-tizen");
    }
  } catch (_err) {}

  return isNativeTizen || persistedEmulation || hasHtmlTizenClass;
}

export function applyTizenModeClass() {
  const active = detectTizenMode();
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.classList.toggle("is-tizen", active);
    document.documentElement.classList.toggle("is-tv", active);
  }
  return active;
}
