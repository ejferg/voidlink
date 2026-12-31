/**
 * Standard Browser / PWA PlatformAdapter implementation for `@voidlink/client-ui`.
 *
 * Designed for desktop, laptop, tablet, and LAN browser streaming (standalone
 * Vite app or served via `@voidlink/bridge` `/play` static route):
 *  - Keyboard, mouse, Gamepad API, and Fullscreen API integration
 *  - Optional `?tv=1` / `?tv=0` sessionStorage override to preview 10-foot TV compositor mode
 *  - Defaults to HEVC (auto-negotiating down to H.264 if browser/host lacks HEVC)
 *  - Clean human-readable browser/OS device naming for RFC 8628 QR/PIN pairing
 */

import { createDefaultPlatformAdapter } from "@voidlink/client-ui";

const TV_EMULATE_KEY = "voidlink_web_tv_emulate";

export const WEB_STORAGE_KEYS = Object.freeze({
  hosts: "voidlink_web_hosts_v1",
  prefs: "voidlink_web_settings_v1",
  gamepadProfiles: "voidlink.web.gamepad-profiles.v1",
  coverCacheDb: "voidlink-web-cover-cache",
});

function parseTvQueryOverride(searchStr) {
  const s = String(searchStr || "");
  if (!s) return null;
  const m = s.match(/[?&]tv=([^&]+)/i);
  if (!m) return null;
  const val = decodeURIComponent(m[1]).trim().toLowerCase();
  if (val === "1" || val === "true") return true;
  if (val === "0" || val === "false") return false;
  return null;
}

export function detectWebTvEmulation(win, sessStorage) {
  const w = win !== undefined ? win : typeof window !== "undefined" ? window : null;
  const ss =
    sessStorage !== undefined
      ? sessStorage
      : w && typeof w.sessionStorage !== "undefined"
        ? w.sessionStorage
        : null;

  const queryOverride = w && w.location ? parseTvQueryOverride(w.location.search) : null;
  if (queryOverride === true) {
    try {
      if (ss) ss.setItem(TV_EMULATE_KEY, "1");
    } catch (_err) {}
    return true;
  }
  if (queryOverride === false) {
    try {
      if (ss) ss.removeItem(TV_EMULATE_KEY);
    } catch (_err) {}
    return false;
  }
  try {
    if (ss && ss.getItem(TV_EMULATE_KEY) === "1") {
      return true;
    }
  } catch (_err) {}
  return false;
}

export function detectWebBrowserDeviceName(nav) {
  const n = nav !== undefined ? nav : typeof navigator !== "undefined" ? navigator : null;
  const ua = n && typeof n.userAgent === "string" ? n.userAgent : "";
  let osLabel = "";
  if (/Macintosh|Mac OS X/i.test(ua)) osLabel = "macOS";
  else if (/Windows/i.test(ua)) osLabel = "Windows";
  else if (/Android/i.test(ua)) osLabel = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) osLabel = "iOS";
  else if (/CrOS/i.test(ua)) osLabel = "ChromeOS";
  else if (/Linux/i.test(ua)) osLabel = "Linux";

  let browserLabel = "Browser";
  if (/Edg\//i.test(ua)) browserLabel = "Edge";
  else if (/Firefox\//i.test(ua)) browserLabel = "Firefox";
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browserLabel = "Chrome";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browserLabel = "Safari";

  const detail = osLabel ? `${osLabel} ${browserLabel}` : browserLabel;
  return `VoidLink Web (${detail})`;
}

export function isWebBackKeyEvent(event) {
  if (!event) return false;
  return (
    event.keyCode === 27 ||
    event.key === "Escape" ||
    event.key === "GoBack" ||
    event.key === "BrowserBack"
  );
}

export function createWebPlatformAdapter() {
  const isTvEmulated = function () {
    return detectWebTvEmulation();
  };

  return createDefaultPlatformAdapter({
    id: "web",
    appName: "VoidLink",
    logPrefix: "[VoidLink-Web]",
    designSystemLabel: "VoidLink Web Client",
    fpsHintText:
      "Stream refresh cadence (60 or 120 FPS depending on display & browser WebRTC support)",
    storageKeys: WEB_STORAGE_KEYS,
    isTvMode: isTvEmulated,
    isTizenWebView: function () {
      return false;
    },
    applyEnvironmentClasses: function () {
      const tvActive = isTvEmulated();
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.classList.add("is-web");
        document.documentElement.classList.toggle("is-tv", tvActive);
      }
      return tvActive;
    },
    registerHardwareKeys: function () {
      if (typeof window === "undefined" || typeof window.addEventListener !== "function") {
        return;
      }
      const onKeyDown = function (ev) {
        // Alt+Enter toggles browser fullscreen cleanly when not typing in an input
        if (!ev || !(ev.altKey && ev.key === "Enter")) return;
        const active = typeof document !== "undefined" ? document.activeElement : null;
        const tag = active && active.tagName ? active.tagName.toUpperCase() : "";
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        ev.preventDefault();
        try {
          if (document.fullscreenElement) {
            if (typeof document.exitFullscreen === "function") {
              document.exitFullscreen().catch(function () {});
            }
          } else if (
            document.documentElement &&
            typeof document.documentElement.requestFullscreen === "function"
          ) {
            document.documentElement.requestFullscreen().catch(function () {});
          }
        } catch (_err) {}
      };
      window.addEventListener("keydown", onKeyDown, false);
      return function () {
        window.removeEventListener("keydown", onKeyDown, false);
      };
    },
    isBackKeyEvent: isWebBackKeyEvent,
    exitApp: function () {
      try {
        if (
          typeof document !== "undefined" &&
          document.fullscreenElement &&
          typeof document.exitFullscreen === "function"
        ) {
          document.exitFullscreen().catch(function () {});
          return true;
        }
      } catch (_err) {}
      return false;
    },
    getStorage: function () {
      return typeof window !== "undefined" ? window.localStorage : null;
    },
    detectLocalSubnetSync: function () {
      return "";
    },
    detectLocalSubnetAsync: function () {
      return Promise.resolve("");
    },
    getDeviceName: function () {
      return detectWebBrowserDeviceName();
    },
    getDefaultCodec: function () {
      return isTvEmulated() ? "h264" : "hevc";
    },
  });
}
