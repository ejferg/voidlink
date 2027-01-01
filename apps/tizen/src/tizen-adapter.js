/**
 * Samsung Tizen 6.5–10 PlatformAdapter implementation for `@voidlink/client-ui`.
 *
 * Strictly Chrome 80+ compatible. Encapsulates all Samsung Tizen APIs:
 *  - Native Tizen + `?tizen=1` local Mac emulation (`html.is-tizen` + `html.is-tv`)
 *  - `tizen.tvinputdevice` key registration & Return/Back (`10009` / `XF86Back`)
 *  - `tizen.application.getCurrentApplication().exit()`
 *  - `window.webapis.network` & `tizen.systeminfo` local LAN subnet detection
 *  - `window.webapis.productinfo.getRealModel()` device naming for QR/PIN pairing
 *  - `window.MoonlightStorage` / `DurableStorage` persistence with Tizen storage keys
 */

import { extractSubnetFromString } from "@voidlink/core";
import { DEFAULT_STORAGE_KEYS, createDefaultPlatformAdapter } from "@voidlink/client-ui";
import { detectTizenMode } from "./ui/tizen-env.js";

const TIZEN_BACK_KEYCODE = 10009;
const TIZEN_BATCH_KEYS = ["Back", "Return", "Info", "MediaPlayPause", "MediaStop"];
const TIZEN_EXTRA_KEYS = [
  "MediaPlayPause",
  "MediaPlay",
  "MediaPause",
  "MediaStop",
  "ColorF0Red",
  "ColorF1Green",
  "ColorF2Yellow",
  "ColorF3Blue",
  "Info",
];

export function detectTizenWebApisSubnet() {
  try {
    if (typeof window !== "undefined" && window.webapis && window.webapis.network) {
      const net = window.webapis.network;
      if (typeof net.getIp === "function") {
        const tvIp = net.getIp();
        const sub = extractSubnetFromString(tvIp);
        if (sub) return sub;
      }
      if (typeof net.getGateway === "function") {
        const gwIp = net.getGateway();
        const gwSub = extractSubnetFromString(gwIp);
        if (gwSub) return gwSub;
      }
    }
  } catch (_err) {}
  return "";
}

export function detectTizenSystemInfoSubnet(timeoutMs) {
  const limitMs = typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : 400;
  return new Promise(function (resolve) {
    let sysInfo = null;
    try {
      if (typeof window !== "undefined" && window.tizen && window.tizen.systeminfo) {
        sysInfo = window.tizen.systeminfo;
      } else if (typeof tizen !== "undefined" && tizen && tizen.systeminfo) {
        sysInfo = tizen.systeminfo;
      }
    } catch (_err) {
      sysInfo = null;
    }
    if (!sysInfo || typeof sysInfo.getPropertyValue !== "function") {
      resolve("");
      return;
    }

    const props = ["ETHERNET_NETWORK", "WIFI_NETWORK"];
    let remaining = props.length;
    let settled = false;
    const setTimer =
      typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
    const clearTimer =
      typeof window !== "undefined" && typeof window.clearTimeout === "function"
        ? window.clearTimeout
        : clearTimeout;

    const finish = function (subnet) {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      resolve(subnet || "");
    };

    const timer = setTimer(function () {
      finish("");
    }, limitMs);

    const onOneDone = function (subnet) {
      if (subnet) {
        finish(subnet);
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        finish("");
      }
    };

    for (let i = 0; i < props.length; i += 1) {
      try {
        sysInfo.getPropertyValue(
          props[i],
          function (info) {
            const sub =
              extractSubnetFromString(info && info.ipAddress) ||
              extractSubnetFromString(info && info.gateway);
            onOneDone(sub);
          },
          function () {
            onOneDone("");
          }
        );
      } catch (_err) {
        onOneDone("");
      }
    }
  });
}

export function registerTizenHardwareKeys() {
  try {
    const tvInput =
      (typeof window !== "undefined" && window.tizen && window.tizen.tvinputdevice) ||
      (typeof tizen !== "undefined" && tizen && tizen.tvinputdevice) ||
      null;
    if (!tvInput) return;

    if (typeof tvInput.registerKeyBatch === "function") {
      try {
        tvInput.registerKeyBatch(TIZEN_BATCH_KEYS);
      } catch (_err) {}
    }

    if (typeof tvInput.registerKey === "function") {
      for (let i = 0; i < TIZEN_EXTRA_KEYS.length; i += 1) {
        try {
          tvInput.registerKey(TIZEN_EXTRA_KEYS[i]);
        } catch (_err) {
          // Key may not exist on all TV models.
        }
      }
    }
  } catch (_err) {
    // Non-Tizen browser.
  }
}

export function detectTizenDeviceName(isTizen) {
  try {
    if (
      typeof window !== "undefined" &&
      window.webapis &&
      window.webapis.productinfo &&
      typeof window.webapis.productinfo.getRealModel === "function"
    ) {
      const model = window.webapis.productinfo.getRealModel();
      if (model && String(model).trim()) {
        return "Samsung TV (" + String(model).trim() + ")";
      }
    }
  } catch (_err) {}
  return isTizen ? "Samsung Tizen TV" : "VoidLink Web Client";
}

export function createTizenPlatformAdapter() {
  const isTizen = function () {
    return detectTizenMode();
  };

  return createDefaultPlatformAdapter({
    id: "tizen",
    appName: "VoidLink-Tizen",
    logPrefix: "[VoidLink-Tizen]",
    designSystemLabel: "One UI Tizen 2026 × VoidLink TV",
    fpsHintText:
      "Stream refresh cadence (60 FPS recommended on Samsung Tizen TVs for lowest WebRTC latency)",
    storageKeys: DEFAULT_STORAGE_KEYS,
    isTvMode: isTizen,
    isTizenWebView: isTizen,
    applyEnvironmentClasses: function () {
      const active = isTizen();
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.classList.toggle("is-tizen", active);
        document.documentElement.classList.toggle("is-tv", active);
      }
      return active;
    },
    registerHardwareKeys: registerTizenHardwareKeys,
    isBackKeyEvent: function (event) {
      if (!event) return false;
      return (
        event.keyCode === TIZEN_BACK_KEYCODE ||
        event.keyCode === 27 ||
        event.keyCode === 461 ||
        event.key === "Escape" ||
        event.key === "XF86Back" ||
        event.key === "GoBack" ||
        event.key === "BrowserBack"
      );
    },
    exitApp: function () {
      try {
        if (
          typeof window !== "undefined" &&
          window.tizen &&
          window.tizen.application &&
          typeof window.tizen.application.getCurrentApplication === "function"
        ) {
          const currentApp = window.tizen.application.getCurrentApplication();
          if (currentApp && typeof currentApp.exit === "function") {
            currentApp.exit();
            return true;
          }
        }
      } catch (_err) {}
      return false;
    },
    getStorage: function () {
      if (typeof window !== "undefined" && window.MoonlightStorage) {
        return window.MoonlightStorage;
      }
      return typeof window !== "undefined" ? window.localStorage : null;
    },
    detectLocalSubnetSync: detectTizenWebApisSubnet,
    detectLocalSubnetAsync: detectTizenSystemInfoSubnet,
    getDeviceName: function () {
      return detectTizenDeviceName(isTizen());
    },
    getDefaultCodec: function () {
      return isTizen() ? "h264" : "hevc";
    },
  });
}
