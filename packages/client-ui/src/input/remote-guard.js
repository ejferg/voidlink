/**
 * Samsung Tizen Remote vs. USB HID Gamepad Double-Input Collision Guard.
 *
 * Samsung TVs frequently synthesize duplicate DOM keydown directional/Enter
 * events when a 2.4GHz USB wireless dongle (e.g. Razer Wolverine V3 Pro 8K PC)
 * or Bluetooth controller is connected. This guard suppresses synthetic
 * directional/OK key events while navigator.getGamepads() polling is actively
 * handling controller input, while always preserving Samsung remote Back
 * (KeyCode 10009 / Escape) and non-conflicting remote keys.
 */

const TIZEN_BACK_KEYCODE = 10009;
const TIZEN_KEYS_TO_REGISTER = [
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

const COLLIDING_KEYS = {
  ArrowUp: true,
  ArrowDown: true,
  ArrowLeft: true,
  ArrowRight: true,
  Enter: true,
  " ": true,
};

const COLLIDING_KEYCODES = {
  37: true,
  38: true,
  39: true,
  40: true,
  13: true,
  32: true,
};

export function registerTizenRemoteKeys() {
  try {
    const tvInput =
      typeof window !== "undefined" &&
      window.tizen &&
      window.tizen.tvinputdevice;
    if (!tvInput || typeof tvInput.registerKey !== "function") {
      return;
    }
    for (let i = 0; i < TIZEN_KEYS_TO_REGISTER.length; i += 1) {
      try {
        tvInput.registerKey(TIZEN_KEYS_TO_REGISTER[i]);
      } catch (_err) {
        // Key may not exist on all TV models.
      }
    }
  } catch (_err) {
    // Non-Tizen browser.
  }
}

export function isTizenBackEvent(event) {
  if (!event) return false;
  return (
    event.keyCode === TIZEN_BACK_KEYCODE ||
    event.keyCode === 461 ||
    event.key === "Escape" ||
    event.key === "XF86Back" ||
    event.key === "GoBack" ||
    event.key === "BrowserBack"
  );
}

export function createRemoteCollisionGuard(options) {
  const opts = options || {};
  const suppressionWindowMs =
    typeof opts.suppressionWindowMs === "number" ? opts.suppressionWindowMs : 350;
  const isStreaming =
    typeof opts.isStreaming === "function" ? opts.isStreaming : function () { return false; };
  const isBackEvent =
    typeof opts.isBackKeyEvent === "function" ? opts.isBackKeyEvent : isTizenBackEvent;
  const registerKeysFn =
    typeof opts.registerHardwareKeys === "function"
      ? opts.registerHardwareKeys
      : registerTizenRemoteKeys;
  const isTextInputFocused = function () {
    const active = document.activeElement;
    if (!active) return false;
    const tag = (active.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  };

  let lastGamepadActivityAt = 0;
  let gamepadPollActive = false;

  function hasConnectedGamepad() {
    if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
      return false;
    }
    try {
      const pads = navigator.getGamepads() || [];
      for (let i = 0; i < pads.length; i += 1) {
        if (pads[i] && pads[i].connected !== false) {
          return true;
        }
      }
    } catch (_err) {
      return false;
    }
    return false;
  }

  function shouldSuppressKeyEvent(event) {
    if (!event) return false;
    if (isBackEvent(event)) {
      return false;
    }
    if (isTextInputFocused()) {
      return false;
    }
    const isColliding =
      Boolean(COLLIDING_KEYS[event.key]) || Boolean(COLLIDING_KEYCODES[event.keyCode]);
    if (!isColliding) {
      return false;
    }
    // During active gameplay with a connected gamepad, block synthetic HID
    // directional/OK DOM events completely so they never hijack focus or click
    // hidden buttons behind the video plane.
    if (isStreaming() && (gamepadPollActive || hasConnectedGamepad())) {
      return true;
    }
    // In 10-foot UI navigation, suppress synthetic HID echoes within the
    // debounce window immediately following a polled gamepad edge.
    const now = performance.now();
    if (lastGamepadActivityAt > 0 && now - lastGamepadActivityAt <= suppressionWindowMs) {
      return true;
    }
    return false;
  }

  function onKeyCapture(event) {
    if (shouldSuppressKeyEvent(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  let installed = false;

  return {
    install: function () {
      if (installed || typeof window === "undefined") return;
      installed = true;
      registerKeysFn();
      window.addEventListener("keydown", onKeyCapture, true);
      window.addEventListener("keyup", onKeyCapture, true);
    },
    uninstall: function () {
      if (!installed || typeof window === "undefined") return;
      installed = false;
      window.removeEventListener("keydown", onKeyCapture, true);
      window.removeEventListener("keyup", onKeyCapture, true);
    },
    markGamepadActivity: function () {
      lastGamepadActivityAt = performance.now();
    },
    setGamepadPollingActive: function (active) {
      gamepadPollActive = Boolean(active);
    },
    shouldSuppressKeyEvent: shouldSuppressKeyEvent,
  };
}
