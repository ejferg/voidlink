/**
 * LG webOS 6–26 PlatformAdapter implementation for `@voidlink/client-ui`.
 *
 * Strictly Chrome 79+ compatible (webOS 6 M79 through webOS 23–26 M94–M120+):
 *  - Hardware Back key (`keyCode === 461`) alongside `appinfo.json` `disableBackHistoryAPI: true`
 *  - Magic Remote `cursorStateChange` listener (switches cleanly between pointer and D-pad focus)
 *  - Native exit via `webOS.platformBack()` / `webOSSystem.close()` / `PalmSystem.deactivate()`
 *  - Local RFC1918 `/24` LAN subnet discovery via Luna `connectionmanager/getStatus`
 *    (`webOS.service.request` or `PalmServiceBridge`) with 400ms timeout guard
 *  - Device model detection (`PalmSystem.deviceInfo` / `webOS.deviceInfo`, e.g. LG 32SR85U-W)
 */

import { extractSubnetFromString } from "@voidlink/core";
import { createDefaultPlatformAdapter } from "@voidlink/client-ui";
import { detectWebOsMode, isNativeWebOsRuntime } from "./webos-env.js";

export const WEBOS_BACK_KEYCODE = 461;

export const WEBOS_STORAGE_KEYS = Object.freeze({
  hosts: "voidlink_webos_hosts_v1",
  prefs: "voidlink_webos_settings_v1",
  gamepadProfiles: "voidlink.webos.gamepad-profiles.v1",
  coverCacheDb: "voidlink-webos-cover-cache",
});

function extractSubnetFromConnectionStatus(payload) {
  if (!payload || typeof payload !== "object") return "";
  const candidates = [
    payload.wired && payload.wired.ipAddress,
    payload.wired && payload.wired.gateway,
    payload.wifi && payload.wifi.ipAddress,
    payload.wifi && payload.wifi.gateway,
    payload.ipAddress,
    payload.gateway,
  ];
  for (let i = 0; i < candidates.length; i += 1) {
    const sub = extractSubnetFromString(candidates[i]);
    if (sub) return sub;
  }
  return "";
}

/**
 * Queries LG webOS `luna://com.webos.service.connectionmanager/getStatus`
 * with a strict timeout guard. Supports both `window.webOS.service.request`
 * and native `window.PalmServiceBridge` without requiring external SDK scripts.
 */
export function detectWebOsLunaSubnet(timeoutMs) {
  const limitMs = typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : 400;
  return new Promise(function (resolve) {
    if (typeof window === "undefined") {
      resolve("");
      return;
    }

    const setTimer =
      typeof window.setTimeout === "function" ? window.setTimeout : setTimeout;
    const clearTimer =
      typeof window.clearTimeout === "function" ? window.clearTimeout : clearTimeout;

    let settled = false;
    let bridge = null;
    const finish = function (subnet) {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      if (bridge && typeof bridge.cancel === "function") {
        try {
          bridge.cancel();
        } catch (_err) {}
      }
      resolve(subnet || "");
    };

    const timer = setTimer(function () {
      finish("");
    }, limitMs);

    // 1. webOSTV.js service wrapper (if present)
    try {
      if (
        window.webOS &&
        window.webOS.service &&
        typeof window.webOS.service.request === "function"
      ) {
        window.webOS.service.request("luna://com.webos.service.connectionmanager", {
          method: "getStatus",
          parameters: {},
          onSuccess: function (res) {
            finish(extractSubnetFromConnectionStatus(res));
          },
          onFailure: function () {
            finish("");
          },
        });
        return;
      }
    } catch (_err) {}

    // 2. Built-in webOS WebView PalmServiceBridge (zero external script dependency)
    try {
      const BridgeCtor = window.PalmServiceBridge || window.webOSServiceBridge;
      if (typeof BridgeCtor === "function") {
        bridge = new BridgeCtor();
        bridge.onservicecallback = function (rawMsg) {
          try {
            const parsed = typeof rawMsg === "string" ? JSON.parse(rawMsg) : rawMsg;
            finish(extractSubnetFromConnectionStatus(parsed));
          } catch (_parseErr) {
            finish("");
          }
        };
        bridge.call("luna://com.webos.service.connectionmanager/getStatus", "{}");
        return;
      }
    } catch (_err) {}

    finish("");
  });
}

export function isWebOsBackKeyEvent(event) {
  if (!event) return false;
  return (
    event.keyCode === WEBOS_BACK_KEYCODE ||
    event.keyCode === 27 ||
    event.key === "Escape" ||
    event.key === "GoBack" ||
    event.key === "BrowserBack" ||
    event.key === "XF86Back"
  );
}

export function readWebOsDeviceModel(win) {
  const w = win !== undefined ? win : typeof window !== "undefined" ? window : null;
  if (!w) return "";
  try {
    const rawInfo =
      (w.webOSSystem && w.webOSSystem.deviceInfo) ||
      (w.PalmSystem && w.PalmSystem.deviceInfo) ||
      "";
    if (rawInfo) {
      const parsed = typeof rawInfo === "string" ? JSON.parse(rawInfo) : rawInfo;
      const model =
        (parsed && (parsed.modelName || parsed.modelNameAscii || parsed.screenModel)) || "";
      if (typeof model === "string" && model.trim()) {
        return model.trim();
      }
    }
  } catch (_err) {}
  return "";
}

export function subscribeWebOsCursorState(listener, doc, win) {
  if (typeof listener !== "function") {
    return function () {};
  }
  const d = doc !== undefined ? doc : typeof document !== "undefined" ? document : null;
  const w = win !== undefined ? win : typeof window !== "undefined" ? window : null;
  if (!d || typeof d.addEventListener !== "function") {
    return function () {};
  }

  // Emit initial cursor visibility if webOS exposes it synchronously
  try {
    const cursorObj =
      (w && w.webOSSystem && w.webOSSystem.cursor) ||
      (w && w.PalmSystem && w.PalmSystem.cursor) ||
      null;
    if (cursorObj && typeof cursorObj.visibility === "boolean") {
      listener(cursorObj.visibility);
    }
  } catch (_err) {}

  const handler = function (ev) {
    if (ev && ev.detail && typeof ev.detail.visibility === "boolean") {
      listener(ev.detail.visibility);
    }
  };

  d.addEventListener("cursorStateChange", handler, false);
  return function () {
    d.removeEventListener("cursorStateChange", handler, false);
  };
}

export function createWebOsPlatformAdapter() {
  let cachedModelName = readWebOsDeviceModel();

  // Opportunistically populate modelName via webOS.deviceInfo() if webOSTV.js is loaded
  try {
    if (
      !cachedModelName &&
      typeof window !== "undefined" &&
      window.webOS &&
      typeof window.webOS.deviceInfo === "function"
    ) {
      window.webOS.deviceInfo(function (info) {
        if (info && typeof info.modelName === "string" && info.modelName.trim()) {
          cachedModelName = info.modelName.trim();
        }
      });
    }
  } catch (_err) {}

  const isWebOs = function () {
    return detectWebOsMode();
  };

  return createDefaultPlatformAdapter({
    id: "webos",
    appName: "VoidLink-webOS",
    logPrefix: "[VoidLink-webOS]",
    designSystemLabel: "One UI TV × VoidLink webOS",
    fpsHintText:
      "Stream refresh cadence (60 FPS recommended on LG webOS TVs & Smart Monitors for lowest WebRTC latency)",
    storageKeys: WEBOS_STORAGE_KEYS,
    isTvMode: isWebOs,
    isTizenWebView: function () {
      return false;
    },
    applyEnvironmentClasses: function () {
      const active = isWebOs();
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.classList.toggle("is-webos", active);
        document.documentElement.classList.toggle("is-tv", active);
      }
      return active;
    },
    registerHardwareKeys: function () {
      if (typeof document === "undefined" || typeof document.addEventListener !== "function") {
        return;
      }
      const onRelaunch = function () {
        try {
          if (typeof window !== "undefined" && typeof window.focus === "function") {
            window.focus();
          }
        } catch (_err) {}
      };
      document.addEventListener("webOSRelaunch", onRelaunch, false);
      return function () {
        document.removeEventListener("webOSRelaunch", onRelaunch, false);
      };
    },
    isBackKeyEvent: isWebOsBackKeyEvent,
    exitApp: function () {
      if (typeof window === "undefined") return false;
      try {
        if (window.webOS && typeof window.webOS.platformBack === "function") {
          window.webOS.platformBack();
          return true;
        }
      } catch (_err) {}

      try {
        if (window.webOSSystem && typeof window.webOSSystem.close === "function") {
          window.webOSSystem.close();
          return true;
        }
      } catch (_err) {}

      try {
        if (window.PalmSystem && typeof window.PalmSystem.deactivate === "function") {
          window.PalmSystem.deactivate();
          return true;
        }
      } catch (_err) {}

      if (isNativeWebOsRuntime()) {
        try {
          if (typeof window.close === "function") {
            window.close();
            return true;
          }
        } catch (_err) {}
      }
      return false;
    },
    getStorage: function () {
      return typeof window !== "undefined" ? window.localStorage : null;
    },
    detectLocalSubnetSync: function () {
      return "";
    },
    detectLocalSubnetAsync: detectWebOsLunaSubnet,
    getDeviceName: function () {
      const model = cachedModelName || readWebOsDeviceModel();
      if (model) {
        return "LG webOS (" + model + ")";
      }
      return isWebOs() ? "LG webOS TV" : "VoidLink Web Client";
    },
    getDefaultCodec: function () {
      return isWebOs() ? "h264" : "hevc";
    },
    onCursorStateChange: function (listener) {
      return subscribeWebOsCursorState(listener);
    },
  });
}
