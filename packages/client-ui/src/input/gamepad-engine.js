/**
 * Unified 120 Hz Gamepad, 2.4GHz Remapper & Velocity-Curve Stick-Mouse Engine
 *
 * Supports:
 *  - Vibepollo Native WebRTC ("input" DataChannel: Limelight bitmask, int16 sticks,
 *    uint8 triggers, gamepad_feedback rumble, Stick-Mouse mouse_move/down/up/wheel)
 *  - WS Gateway v1 / Direct v2 ("control" + "gamepad" DataChannels, protocol v2)
 *  - Per-controller remapping, inner/outer deadzone calibration, rumble gain & swap
 *  - Start + Select (750 ms hold) chord to toggle the VoidLink 10-foot Toolbox
 *
 * Strictly Chrome 85–compatible.
 */

import { applyDeadzoneRange, createGamepadProfileStore } from "./gamepad-profiles.js";

const POLL_INTERVAL_MS = 1000 / 120;
const VIBEPOLLO_HEARTBEAT_MS = 500;
const WS_KEEPALIVE_MS = 250;
const CHORD_HOLD_MS = 500;
const RUMBLE_DURATION_MS = 5000;
const MAX_BUFFERED_BYTES = 64 * 1024;

// Moonlight / Limelight button bitmask expected by Vibepollo src/webrtc_stream.cpp
export const LIMELIGHT_BUTTONS = {
  DPAD_UP: 0x0001,
  DPAD_DOWN: 0x0002,
  DPAD_LEFT: 0x0004,
  DPAD_RIGHT: 0x0008,
  START: 0x0010,
  BACK: 0x0020,
  LEFT_STICK: 0x0040,
  RIGHT_STICK: 0x0080,
  LB: 0x0100,
  RB: 0x0200,
  GUIDE: 0x0400,
  A: 0x1000,
  B: 0x2000,
  X: 0x4000,
  Y: 0x8000,
  PADDLE1: 0x010000,
  PADDLE2: 0x020000,
  PADDLE3: 0x040000,
  PADDLE4: 0x080000,
  TOUCHPAD: 0x100000,
  MISC: 0x200000,
};

// Gamepad Protocol v2 bitmask expected by tsoas & OpenstreamCo hosts
export const WS_GAMEPAD_BUTTONS = {
  A: 1 << 0,
  B: 1 << 1,
  X: 1 << 2,
  Y: 1 << 3,
  LB: 1 << 4,
  RB: 1 << 5,
  BACK: 1 << 6,
  START: 1 << 7,
  LEFT_STICK: 1 << 8,
  RIGHT_STICK: 1 << 9,
  DPAD_UP: 1 << 10,
  DPAD_DOWN: 1 << 11,
  DPAD_LEFT: 1 << 12,
  DPAD_RIGHT: 1 << 13,
  GUIDE: 1 << 14,
};

const LIMELIGHT_KEYS = [
  ["A", LIMELIGHT_BUTTONS.A],
  ["B", LIMELIGHT_BUTTONS.B],
  ["X", LIMELIGHT_BUTTONS.X],
  ["Y", LIMELIGHT_BUTTONS.Y],
  ["LB", LIMELIGHT_BUTTONS.LB],
  ["RB", LIMELIGHT_BUTTONS.RB],
  ["BACK", LIMELIGHT_BUTTONS.BACK],
  ["START", LIMELIGHT_BUTTONS.START],
  ["LEFT_STICK", LIMELIGHT_BUTTONS.LEFT_STICK],
  ["RIGHT_STICK", LIMELIGHT_BUTTONS.RIGHT_STICK],
  ["DPAD_UP", LIMELIGHT_BUTTONS.DPAD_UP],
  ["DPAD_DOWN", LIMELIGHT_BUTTONS.DPAD_DOWN],
  ["DPAD_LEFT", LIMELIGHT_BUTTONS.DPAD_LEFT],
  ["DPAD_RIGHT", LIMELIGHT_BUTTONS.DPAD_RIGHT],
  ["GUIDE", LIMELIGHT_BUTTONS.GUIDE],
];

const WS_KEYS = [
  ["A", WS_GAMEPAD_BUTTONS.A],
  ["B", WS_GAMEPAD_BUTTONS.B],
  ["X", WS_GAMEPAD_BUTTONS.X],
  ["Y", WS_GAMEPAD_BUTTONS.Y],
  ["LB", WS_GAMEPAD_BUTTONS.LB],
  ["RB", WS_GAMEPAD_BUTTONS.RB],
  ["BACK", WS_GAMEPAD_BUTTONS.BACK],
  ["START", WS_GAMEPAD_BUTTONS.START],
  ["LEFT_STICK", WS_GAMEPAD_BUTTONS.LEFT_STICK],
  ["RIGHT_STICK", WS_GAMEPAD_BUTTONS.RIGHT_STICK],
  ["DPAD_UP", WS_GAMEPAD_BUTTONS.DPAD_UP],
  ["DPAD_DOWN", WS_GAMEPAD_BUTTONS.DPAD_DOWN],
  ["DPAD_LEFT", WS_GAMEPAD_BUTTONS.DPAD_LEFT],
  ["DPAD_RIGHT", WS_GAMEPAD_BUTTONS.DPAD_RIGHT],
  ["GUIDE", WS_GAMEPAD_BUTTONS.GUIDE],
];

function getGamepadsSafe() {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return [];
  }
  try {
    const pads = navigator.getGamepads();
    return pads ? Array.prototype.slice.call(pads) : [];
  } catch (_err) {
    return [];
  }
}

function readButtonPressed(gamepad, index) {
  const b = gamepad && gamepad.buttons && gamepad.buttons[index];
  if (!b) return false;
  return Boolean(b.pressed) || Number(b.value) > 0.5;
}

function readButtonValue(gamepad, index) {
  const b = gamepad && gamepad.buttons && gamepad.buttons[index];
  return b && typeof b.value === "number" && isFinite(b.value) ? b.value : 0;
}

function readAxis(gamepad, index) {
  const v = gamepad && gamepad.axes ? gamepad.axes[index] : 0;
  return typeof v === "number" && isFinite(v) ? v : 0;
}

function toInt16(value) {
  const clamped = Math.min(1, Math.max(-1, value));
  return Math.round(clamped * 32767);
}

function toUint8(value) {
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 255);
}

export function detectControllerType(id) {
  const lower = String(id || "").toLowerCase();
  if (lower.indexOf("nintendo") !== -1 || lower.indexOf("switch") !== -1 || lower.indexOf("joy-con") !== -1) {
    return 3; // Nintendo
  }
  if (
    lower.indexOf("xbox") !== -1 ||
    lower.indexOf("045e") !== -1 ||
    lower.indexOf("microsoft") !== -1 ||
    lower.indexOf("razer") !== -1 ||
    lower.indexOf("wolverine") !== -1
  ) {
    return 1; // Xbox (including Razer Wolverine V3 Pro)
  }
  if (
    lower.indexOf("playstation") !== -1 ||
    lower.indexOf("dualshock") !== -1 ||
    lower.indexOf("dualsense") !== -1 ||
    lower.indexOf("054c") !== -1 ||
    lower.indexOf("wireless controller") !== -1
  ) {
    return 2; // PlayStation
  }
  return 0; // Unknown
}

/**
 * Computes smooth non-linear pointer delta (normalized screen units/sec)
 * from a deadzoned stick vector [-1..1] using configurable speed (5..40, default 15)
 * and acceleration curve ("linear"=1.0, "balanced"=1.6, "precision"=2.0).
 */
export function computeStickMouseVelocity(x, y, speedSetting, curveMode) {
  const mag = Math.min(1, Math.sqrt(x * x + y * y));
  if (mag <= 0.001) {
    return { vx: 0, vy: 0 };
  }
  let speedMul = 1.0;
  if (typeof speedSetting === "number" && isFinite(speedSetting)) {
    // Support both new 5..40 scale (15 = 1.0x) and legacy 0.4..2.5 multiplier
    speedMul = speedSetting > 3.5 ? speedSetting / 15 : speedSetting;
  }
  const exp =
    curveMode === "linear"
      ? 1.0
      : curveMode === "precision"
        ? 2.0
        : 1.6;
  const curvedMag = Math.pow(mag, exp);
  const velocity = (0.08 * mag + 0.92 * curvedMag) * 0.72 * speedMul;
  return {
    vx: (x / mag) * velocity,
    vy: (y / mag) * velocity,
  };
}

function readMappedButtons(gamepad, profile, keyTable, includePsTouchpad) {
  const map = profile.buttonMap;
  let mask = 0;
  for (let i = 0; i < keyTable.length; i += 1) {
    const logicalKey = keyTable[i][0];
    const bit = keyTable[i][1];
    const physicalIdx = map[logicalKey];
    if (typeof physicalIdx === "number" && readButtonPressed(gamepad, physicalIdx)) {
      mask |= bit;
    }
  }
  if (includePsTouchpad && gamepad.buttons && gamepad.buttons.length > 17) {
    if (readButtonPressed(gamepad, 17)) {
      mask |= LIMELIGHT_BUTTONS.TOUCHPAD;
    }
  }
  return mask;
}

function snapshotChanged(a, b) {
  if (!a || !b) return true;
  return (
    a.buttons !== b.buttons ||
    a.lt !== b.lt ||
    a.rt !== b.rt ||
    a.lsX !== b.lsX ||
    a.lsY !== b.lsY ||
    a.rsX !== b.rsX ||
    a.rsY !== b.rsY
  );
}

function triggerRumble(gamepad, strongMag, weakMag, profile) {
  const actuator = gamepad && gamepad.vibrationActuator;
  if (!actuator || typeof actuator.playEffect !== "function") {
    return;
  }
  const gain = profile && typeof profile.rumbleGain === "number" ? profile.rumbleGain : 1.0;
  const swap = Boolean(profile && profile.rumbleSwap);
  const s = Math.min(1, Math.max(0, (swap ? weakMag : strongMag) * gain));
  const w = Math.min(1, Math.max(0, (swap ? strongMag : weakMag) * gain));
  try {
    const res = actuator.playEffect("dual-rumble", {
      startDelay: 0,
      duration: RUMBLE_DURATION_MS,
      strongMagnitude: s,
      weakMagnitude: w,
    });
    if (res && typeof res.catch === "function") {
      res.catch(function () {});
    }
  } catch (_err) {}
}

export function createGamepadEngine(options) {
  const opts = options || {};
  const mode = opts.mode === "ws-gateway" ? "ws-gateway" : "vibepollo";
  const profileStore = opts.profileStore || createGamepadProfileStore();
  const getInputChannel = opts.getInputChannel || function () { return null; };
  const getControlChannel = opts.getControlChannel || function () { return null; };
  const getGamepadChannel = opts.getGamepadChannel || function () { return null; };
  const isSuspended = opts.isSuspended || function () { return false; };
  const onToolboxChord = opts.onToolboxChord || function () {};
  const onActivity = opts.onActivity || function () {};
  const onControllerChange = opts.onControllerChange || function () {};
  const onStickMouseChange = opts.onStickMouseChange || function () {};
  const getRuntimeOptions =
    typeof opts.getRuntimeOptions === "function"
      ? opts.getRuntimeOptions
      : function () { return {}; };

  let pollTimer = null;
  let running = false;
  let chordStartAt = 0;
  let chordFired = false;
  let lastPollTime = 0;
  let lastEmulatedType = "";

  function readRuntimeOpts() {
    const rt = getRuntimeOptions() || {};
    const holdMs =
      typeof rt.radialMenuDelayMs === "number" && isFinite(rt.radialMenuDelayMs)
        ? Math.min(1200, Math.max(300, rt.radialMenuDelayMs))
        : CHORD_HOLD_MS;
    const speedLevel =
      typeof rt.stickMouseSpeed === "number" && isFinite(rt.stickMouseSpeed)
        ? Math.min(40, Math.max(5, rt.stickMouseSpeed))
        : 15;
    const curveMode =
      rt.stickMouseCurve === "linear" || rt.stickMouseCurve === "precision"
        ? rt.stickMouseCurve
        : "balanced";
    const multiController = rt.multiController !== false;
    const emulatedController = rt.emulatedController === "dualshock4" ? "dualshock4" : "xbox360";
    const emulatedGamepadType = emulatedController === "dualshock4" ? 2 : 1;
    const stickDeadzoneOverride =
      typeof rt.stickDeadzone === "number" && isFinite(rt.stickDeadzone)
        ? Math.min(0.25, Math.max(0, rt.stickDeadzone))
        : null;
    return {
      holdMs: holdMs,
      speedLevel: speedLevel,
      curveMode: curveMode,
      multiController: multiController,
      emulatedController: emulatedController,
      emulatedGamepadType: emulatedGamepadType,
      stickDeadzoneOverride: stickDeadzoneOverride,
    };
  }

  // Stick-Mouse state (Vibepollo native "input" channel)
  let stickMouseEnabled = false;
  let cursorX = 0.5;
  let cursorY = 0.5;
  let mouseButtonsHeld = 0; // bit 0=left, bit 1=right, bit 2=middle
  let prevMouseDpad = 0;

  const tracked = new Map(); // browserIndex -> record

  function sendJson(channel, payload) {
    if (!channel || channel.readyState !== "open") {
      return false;
    }
    if (Number(channel.bufferedAmount) > MAX_BUFFERED_BYTES) {
      return false;
    }
    try {
      channel.send(JSON.stringify(payload));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function activeMask() {
    let mask = 0;
    tracked.forEach(function (rec) {
      if (rec.connected && rec.slot >= 0 && rec.slot < 16) {
        mask |= 1 << rec.slot;
      }
    });
    return mask;
  }

  function getCachedProfile(rec) {
    const ver = profileStore.getVersion();
    if (!rec.profile || rec.profileVersion !== ver) {
      rec.profile = profileStore.getProfile(rec.id);
      rec.profileVersion = ver;
    }
    return rec.profile;
  }

  function releaseStickMouseButtons(now) {
    const mods = { alt: false, ctrl: false, shift: false, meta: false };
    const ch = getInputChannel();
    if (mouseButtonsHeld & 1) {
      sendJson(ch, { type: "mouse_up", button: 0, x: cursorX, y: cursorY, modifiers: mods, ts: Math.round(now) });
    }
    if (mouseButtonsHeld & 2) {
      sendJson(ch, { type: "mouse_up", button: 2, x: cursorX, y: cursorY, modifiers: mods, ts: Math.round(now) });
    }
    if (mouseButtonsHeld & 4) {
      sendJson(ch, { type: "mouse_up", button: 1, x: cursorX, y: cursorY, modifiers: mods, ts: Math.round(now) });
    }
    mouseButtonsHeld = 0;
    prevMouseDpad = 0;
  }

  function setStickMouseMode(enabled) {
    const next = Boolean(enabled) && mode === "vibepollo";
    if (stickMouseEnabled === next) {
      return stickMouseEnabled;
    }
    stickMouseEnabled = next;
    const now = performance.now();
    if (!stickMouseEnabled) {
      releaseStickMouseButtons(now);
    } else {
      // Neutralize controller sticks/buttons on host when entering Stick-Mouse mode.
      tracked.forEach(function (rec) {
        if (rec.announced) {
          sendJson(getInputChannel(), {
            type: "gamepad_state",
            id: rec.slot,
            activeMask: activeMask(),
            buttons: 0,
            gamepadType: rec.type,
            capabilities: rec.capabilities,
            supportedButtons: rec.supportedButtons,
            lt: 0, rt: 0, lsX: 0, lsY: 0, rsX: 0, rsY: 0,
            ts: Math.round(now),
          });
          rec.lastSnapshot = null;
        }
      });
    }
    onStickMouseChange(stickMouseEnabled);
    return stickMouseEnabled;
  }

  function announceController(rec, pad) {
    const now = Math.round(performance.now());
    if (mode === "vibepollo") {
      const ch = getInputChannel();
      const sent = sendJson(ch, {
        type: "gamepad_connect",
        id: rec.slot,
        gamepadType: rec.type,
        capabilities: rec.capabilities,
        supportedButtons: rec.supportedButtons,
        ts: now,
      });
      if (sent) rec.announced = true;
    } else {
      const ch = getControlChannel();
      const hasDualRumble = Boolean(pad && pad.vibrationActuator && typeof pad.vibrationActuator.playEffect === "function");
      const sent = sendJson(ch, {
        v: 2,
        type: "gamepad-connected",
        controllerId: rec.slot,
        index: rec.browserIndex,
        browserIndex: rec.browserIndex,
        id: rec.id,
        mapping: rec.mapping,
        buttons: rec.buttonCount,
        axes: rec.axisCount,
        dualRumble: hasDualRumble,
        triggerRumble: false,
      });
      if (sent) rec.announced = true;
    }
  }

  function disconnectController(rec) {
    const now = Math.round(performance.now());
    rec.connected = false;
    if (mode === "vibepollo") {
      sendJson(getInputChannel(), {
        type: "gamepad_disconnect",
        id: rec.slot,
        activeMask: activeMask(),
        ts: now,
      });
    } else {
      sendJson(getControlChannel(), {
        v: 2,
        type: "gamepad-disconnected",
        controllerId: rec.slot,
      });
    }
  }

  function processStickMouse(pad, profile, now, dtSec, rtOpts) {
    const ch = getInputChannel();
    if (!ch || ch.readyState !== "open") return;
    const ax = profile.axisMap;
    const innerDz =
      rtOpts && typeof rtOpts.stickDeadzoneOverride === "number"
        ? rtOpts.stickDeadzoneOverride
        : profile.innerDeadzone;
    const lx = applyDeadzoneRange(readAxis(pad, ax.lsX), innerDz, profile.outerDeadzone);
    const ly = applyDeadzoneRange(readAxis(pad, ax.lsY) * (ax.invertLsY ? -1 : 1), innerDz, profile.outerDeadzone);
    const rx = applyDeadzoneRange(readAxis(pad, ax.rsX), innerDz, profile.outerDeadzone);
    const ry = applyDeadzoneRange(readAxis(pad, ax.rsY) * (ax.invertRsY ? -1 : 1), innerDz, profile.outerDeadzone);

    let sx = 0;
    let sy = 0;
    if (profile.stickMouseStick === "left") {
      sx = lx; sy = ly;
    } else if (profile.stickMouseStick === "right") {
      sx = rx; sy = ry;
    } else {
      const lMag = Math.abs(lx) + Math.abs(ly);
      const rMag = Math.abs(rx) + Math.abs(ry);
      if (lMag >= rMag) { sx = lx; sy = ly; } else { sx = rx; sy = ry; }
    }

    const mods = { alt: false, ctrl: false, shift: false, meta: false };
    const effectiveSpeed =
      rtOpts && typeof rtOpts.speedLevel === "number"
        ? rtOpts.speedLevel * (profile.stickMouseSpeed || 1.0)
        : profile.stickMouseSpeed;
    const vel = computeStickMouseVelocity(sx, sy, effectiveSpeed, rtOpts ? rtOpts.curveMode : "balanced");
    if (vel.vx !== 0 || vel.vy !== 0) {
      cursorX = Math.min(1, Math.max(0, cursorX + vel.vx * dtSec));
      cursorY = Math.min(1, Math.max(0, cursorY + vel.vy * dtSec));
      onActivity();
      sendJson(ch, {
        type: "mouse_move",
        x: cursorX,
        y: cursorY,
        buttons: mouseButtonsHeld,
        modifiers: mods,
        ts: Math.round(now),
      });
    }

    const aDown = readButtonPressed(pad, profile.buttonMap.A);
    const bDown = readButtonPressed(pad, profile.buttonMap.B);
    const xDown = readButtonPressed(pad, profile.buttonMap.X);

    const handleBtn = function (bit, domButton, isDown) {
      const wasDown = Boolean(mouseButtonsHeld & bit);
      if (isDown && !wasDown) {
        mouseButtonsHeld |= bit;
        onActivity();
        sendJson(ch, { type: "mouse_down", button: domButton, x: cursorX, y: cursorY, modifiers: mods, ts: Math.round(now) });
      } else if (!isDown && wasDown) {
        mouseButtonsHeld &= ~bit;
        sendJson(ch, { type: "mouse_up", button: domButton, x: cursorX, y: cursorY, modifiers: mods, ts: Math.round(now) });
      }
    };
    handleBtn(1, 0, aDown);
    handleBtn(2, 2, bDown);
    handleBtn(4, 1, xDown);

    // D-pad scroll clicks
    let dpad = 0;
    if (readButtonPressed(pad, profile.buttonMap.DPAD_UP)) dpad |= 1;
    if (readButtonPressed(pad, profile.buttonMap.DPAD_DOWN)) dpad |= 2;
    if (readButtonPressed(pad, profile.buttonMap.DPAD_LEFT)) dpad |= 4;
    if (readButtonPressed(pad, profile.buttonMap.DPAD_RIGHT)) dpad |= 8;
    const rising = dpad & ~prevMouseDpad;
    prevMouseDpad = dpad;
    if (rising) {
      onActivity();
      const dy = (rising & 1) ? -1 : (rising & 2) ? 1 : 0;
      const dx = (rising & 8) ? 1 : (rising & 4) ? -1 : 0;
      if (dx !== 0 || dy !== 0) {
        sendJson(ch, { type: "wheel", dx: dx, dy: dy, x: cursorX, y: cursorY, modifiers: mods, ts: Math.round(now) });
      }
    }
  }

  function pollOnce() {
    if (!running) return;
    const pads = getGamepadsSafe();
    const seen = {};
    const now = performance.now();
    const dtSec = lastPollTime > 0 ? Math.min(0.05, Math.max(0.001, (now - lastPollTime) / 1000)) : POLL_INTERVAL_MS / 1000;
    lastPollTime = now;
    const rtOpts = readRuntimeOpts();
    if (lastEmulatedType && lastEmulatedType !== rtOpts.emulatedController) {
      tracked.forEach(function (r) {
        r.type = rtOpts.emulatedGamepadType;
        r.announced = false;
      });
    }
    lastEmulatedType = rtOpts.emulatedController;

    let changedCount = false;
    let anyChordHeld = false;

    for (let i = 0; i < pads.length; i += 1) {
      const pad = pads[i];
      if (!pad || pad.connected === false) continue;
      seen[pad.index] = true;

      let rec = tracked.get(pad.index);
      if (!rec) {
        const type = rtOpts.emulatedGamepadType || detectControllerType(pad.id);
        let supportedButtons = 0;
        for (let m = 0; m < LIMELIGHT_KEYS.length; m += 1) {
          supportedButtons |= LIMELIGHT_KEYS[m][1];
        }
        const capabilities = pad.buttons && pad.buttons.length > 6 ? 0x01 : 0;
        rec = {
          browserIndex: pad.index,
          slot: Math.min(3, tracked.size),
          id: pad.id || "Gamepad " + String(pad.index),
          mapping: pad.mapping || "standard",
          buttonCount: pad.buttons ? pad.buttons.length : 0,
          axisCount: pad.axes ? pad.axes.length : 0,
          type: type,
          capabilities: capabilities,
          supportedButtons: supportedButtons,
          connected: true,
          announced: false,
          seq: 0,
          lastSentAt: 0,
          lastSnapshot: null,
          profile: null,
          profileVersion: -1,
        };
        tracked.set(pad.index, rec);
        changedCount = true;
      }

      rec.type = rtOpts.emulatedGamepadType;
      const profile = getCachedProfile(rec);

      // Multi-Controller Mode: when OFF, only slot 0 (P1) forwards controller packets.
      if (!rtOpts.multiController && rec.slot > 0) {
        if (rec.announced) {
          disconnectController(rec);
          rec.announced = false;
          rec.connected = true;
        }
        continue;
      }

      // Long-press Start (configurable 0.3s-1.2s) OR Start + Select opens/closes Radial Menu.
      const startHeld = readButtonPressed(pad, profile.buttonMap.START);
      const backHeld = readButtonPressed(pad, profile.buttonMap.BACK);
      if (rec.slot === 0 && (startHeld || (startHeld && backHeld))) {
        anyChordHeld = true;
      }

      if (isSuspended()) {
        continue;
      }

      if (stickMouseEnabled && mode === "vibepollo") {
        if (rec.slot === 0) {
          processStickMouse(pad, profile, now, dtSec, rtOpts);
        }
        continue;
      }

      if (!rec.announced) {
        announceController(rec, pad);
      }
      if (!rec.announced) {
        continue;
      }

      const ax = profile.axisMap;
      const innerDz =
        typeof rtOpts.stickDeadzoneOverride === "number"
          ? rtOpts.stickDeadzoneOverride
          : profile.innerDeadzone;
      const rawLsX = applyDeadzoneRange(readAxis(pad, ax.lsX), innerDz, profile.outerDeadzone);
      const rawLsY = applyDeadzoneRange(readAxis(pad, ax.lsY) * (ax.invertLsY ? -1 : 1), innerDz, profile.outerDeadzone);
      const rawRsX = applyDeadzoneRange(readAxis(pad, ax.rsX), innerDz, profile.outerDeadzone);
      const rawRsY = applyDeadzoneRange(readAxis(pad, ax.rsY) * (ax.invertRsY ? -1 : 1), innerDz, profile.outerDeadzone);
      const ltVal = readButtonValue(pad, profile.buttonMap.LT);
      const rtVal = readButtonValue(pad, profile.buttonMap.RT);

      if (mode === "vibepollo") {
        const snap = {
          buttons: readMappedButtons(pad, profile, LIMELIGHT_KEYS, rec.type === 2),
          lt: toUint8(ltVal),
          rt: toUint8(rtVal),
          lsX: toInt16(rawLsX),
          lsY: toInt16(-rawLsY),
          rsX: toInt16(rawRsX),
          rsY: toInt16(-rawRsY),
        };
        const changed = snapshotChanged(snap, rec.lastSnapshot);
        if (changed) {
          onActivity();
        }
        if (changed || now - rec.lastSentAt >= VIBEPOLLO_HEARTBEAT_MS) {
          const sent = sendJson(getInputChannel(), {
            type: "gamepad_state",
            id: rec.slot,
            activeMask: activeMask(),
            buttons: snap.buttons,
            gamepadType: rec.type,
            capabilities: rec.capabilities,
            supportedButtons: rec.supportedButtons,
            lt: snap.lt,
            rt: snap.rt,
            lsX: snap.lsX,
            lsY: snap.lsY,
            rsX: snap.rsX,
            rsY: snap.rsY,
            ts: Math.round(now),
          });
          if (sent) {
            rec.lastSnapshot = snap;
            rec.lastSentAt = now;
          }
        }
      } else {
        const snap = {
          buttons: readMappedButtons(pad, profile, WS_KEYS, false),
          lt: ltVal,
          rt: rtVal,
          lsX: rawLsX,
          lsY: rawLsY,
          rsX: rawRsX,
          rsY: rawRsY,
        };
        const changed = snapshotChanged(snap, rec.lastSnapshot);
        if (changed) {
          onActivity();
        }
        if (changed || now - rec.lastSentAt >= WS_KEEPALIVE_MS) {
          rec.seq += 1;
          const sent = sendJson(getGamepadChannel(), {
            v: 2,
            type: "gamepad-state",
            controllerId: rec.slot,
            seq: rec.seq,
            timestampMs: now,
            buttons: snap.buttons,
            leftTrigger: snap.lt,
            rightTrigger: snap.rt,
            leftStickX: snap.lsX,
            leftStickY: snap.lsY,
            rightStickX: snap.rsX,
            rightStickY: snap.rsY,
          });
          if (sent) {
            rec.lastSnapshot = snap;
            rec.lastSentAt = now;
          }
        }
      }
    }

    if (anyChordHeld) {
      if (chordStartAt === 0) {
        chordStartAt = now;
      } else if (!chordFired && now - chordStartAt >= rtOpts.holdMs) {
        chordFired = true;
        onToolboxChord();
      }
    } else {
      chordStartAt = 0;
      chordFired = false;
    }

    const toDelete = [];
    tracked.forEach(function (rec, idx) {
      if (!seen[idx]) {
        disconnectController(rec);
        toDelete.push(idx);
        changedCount = true;
      }
    });
    for (let i = 0; i < toDelete.length; i += 1) {
      tracked.delete(toDelete[i]);
    }
    if (changedCount) {
      const names = [];
      tracked.forEach(function (rec) {
        names.push(rec.id);
      });
      onControllerChange(names);
    }
  }

  function handleHostFeedback(message) {
    if (!message || typeof message !== "object") return;
    const pads = getGamepadsSafe();
    if (message.type === "gamepad_feedback" && message.event === "rumble") {
      const slot = Number(message.id) || 0;
      const strong = (Number(message.lowfreq) || 0) / 65535;
      const weak = (Number(message.highfreq) || 0) / 65535;
      tracked.forEach(function (rec) {
        if (rec.slot === slot) {
          const pad = pads.find(function (p) { return p && p.index === rec.browserIndex; });
          triggerRumble(pad, strong, weak, getCachedProfile(rec));
        }
      });
    } else if (message.type === "rumble") {
      const slot = Number(message.controllerId);
      const strong = Number(message.strongMagnitude) || 0;
      const weak = Number(message.weakMagnitude) || 0;
      tracked.forEach(function (rec) {
        if (rec.slot === slot) {
          const pad = pads.find(function (p) { return p && p.index === rec.browserIndex; });
          triggerRumble(pad, strong, weak, getCachedProfile(rec));
        }
      });
    }
  }

  return {
    start: function () {
      if (running) return;
      running = true;
      lastPollTime = performance.now();
      pollOnce();
      pollTimer = window.setInterval(pollOnce, POLL_INTERVAL_MS);
    },
    stop: function () {
      if (!running) return;
      running = false;
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      if (stickMouseEnabled) {
        releaseStickMouseButtons(performance.now());
        stickMouseEnabled = false;
      }
      tracked.forEach(function (rec) {
        disconnectController(rec);
      });
      tracked.clear();
      chordStartAt = 0;
      chordFired = false;
    },
    reannounceAll: function () {
      tracked.forEach(function (rec) {
        rec.announced = false;
      });
    },
    isStickMouseEnabled: function () {
      return stickMouseEnabled;
    },
    setStickMouseMode: setStickMouseMode,
    toggleStickMouseMode: function () {
      return setStickMouseMode(!stickMouseEnabled);
    },
    handleHostFeedback: handleHostFeedback,
    sendMouseMove: function (xNorm, yNorm, buttons, modifiers) {
      if (mode !== "vibepollo") return false;
      return sendJson(getInputChannel(), {
        type: "mouse_move",
        x: xNorm,
        y: yNorm,
        buttons: buttons || 0,
        modifiers: modifiers || { alt: false, ctrl: false, shift: false, meta: false },
        ts: Math.round(performance.now()),
      });
    },
    sendMouseButton: function (down, button, xNorm, yNorm, modifiers) {
      if (mode !== "vibepollo") return false;
      return sendJson(getInputChannel(), {
        type: down ? "mouse_down" : "mouse_up",
        button: button,
        x: xNorm,
        y: yNorm,
        modifiers: modifiers || { alt: false, ctrl: false, shift: false, meta: false },
        ts: Math.round(performance.now()),
      });
    },
    sendWheel: function (dx, dy, xNorm, yNorm, modifiers) {
      if (mode !== "vibepollo") return false;
      return sendJson(getInputChannel(), {
        type: "wheel",
        dx: dx,
        dy: dy,
        x: xNorm || 0.5,
        y: yNorm || 0.5,
        modifiers: modifiers || { alt: false, ctrl: false, shift: false, meta: false },
        ts: Math.round(performance.now()),
      });
    },
    sendKey: function (down, key, code, repeat, modifiers) {
      if (mode !== "vibepollo") return false;
      return sendJson(getInputChannel(), {
        type: down ? "key_down" : "key_up",
        key: key,
        code: code,
        repeat: Boolean(repeat),
        modifiers: modifiers || { alt: false, ctrl: false, shift: false, meta: false },
        ts: Math.round(performance.now()),
      });
    },
    sendKeyCombo: function (codes) {
      if (mode !== "vibepollo" || !Array.isArray(codes) || codes.length === 0) return false;
      const ch = getInputChannel();
      if (!ch || ch.readyState !== "open") return false;
      const mods = {
        ctrl: codes.indexOf("ControlLeft") !== -1 || codes.indexOf("ControlRight") !== -1,
        shift: codes.indexOf("ShiftLeft") !== -1 || codes.indexOf("ShiftRight") !== -1,
        alt: codes.indexOf("AltLeft") !== -1 || codes.indexOf("AltRight") !== -1,
        meta: codes.indexOf("MetaLeft") !== -1 || codes.indexOf("MetaRight") !== -1,
      };
      const keyName = function (code) {
        if (code === "MetaLeft" || code === "MetaRight") return "Meta";
        if (code === "ControlLeft" || code === "ControlRight") return "Control";
        if (code === "ShiftLeft" || code === "ShiftRight") return "Shift";
        if (code === "AltLeft" || code === "AltRight") return "Alt";
        if (code === "Space") return " ";
        if (code.indexOf("Key") === 0 && code.length === 4) return code.charAt(3).toLowerCase();
        if (code.indexOf("Digit") === 0 && code.length === 6) return code.charAt(5);
        return code;
      };
      for (let i = 0; i < codes.length; i += 1) {
        const c = codes[i];
        sendJson(ch, {
          type: "key_down",
          key: keyName(c),
          code: c,
          repeat: false,
          modifiers: mods,
          ts: Math.round(performance.now()),
        });
      }
      window.setTimeout(function () {
        const ch2 = getInputChannel();
        for (let i = codes.length - 1; i >= 0; i -= 1) {
          const c = codes[i];
          sendJson(ch2, {
            type: "key_up",
            key: keyName(c),
            code: c,
            repeat: false,
            modifiers: { alt: false, ctrl: false, shift: false, meta: false },
            ts: Math.round(performance.now()),
          });
        }
      }, 65);
      return true;
    },
    sendText: function (text) {
      if (mode !== "vibepollo" || !text) return false;
      const ch = getInputChannel();
      if (!ch || ch.readyState !== "open") return false;
      const str = String(text);
      for (let i = 0; i < str.length; i += 1) {
        const chChar = str.charAt(i);
        let code = "";
        let needShift = false;
        if (chChar >= "a" && chChar <= "z") {
          code = "Key" + chChar.toUpperCase();
        } else if (chChar >= "A" && chChar <= "Z") {
          code = "Key" + chChar;
          needShift = true;
        } else if (chChar >= "0" && chChar <= "9") {
          code = "Digit" + chChar;
        } else if (chChar === " ") {
          code = "Space";
        } else if (chChar === "\n") {
          code = "Enter";
        }
        if (!code) continue;
        const delayMs = i * 24;
        (function (c, k, sh, ms) {
          window.setTimeout(function () {
            const cRef = getInputChannel();
            const m = { alt: false, ctrl: false, shift: sh, meta: false };
            if (sh) {
              sendJson(cRef, { type: "key_down", key: "Shift", code: "ShiftLeft", repeat: false, modifiers: m, ts: Math.round(performance.now()) });
            }
            sendJson(cRef, { type: "key_down", key: k, code: c, repeat: false, modifiers: m, ts: Math.round(performance.now()) });
            sendJson(cRef, { type: "key_up", key: k, code: c, repeat: false, modifiers: m, ts: Math.round(performance.now()) });
            if (sh) {
              sendJson(cRef, { type: "key_up", key: "Shift", code: "ShiftLeft", repeat: false, modifiers: { alt: false, ctrl: false, shift: false, meta: false }, ts: Math.round(performance.now()) });
            }
          }, ms);
        })(code, chChar, needShift, delayMs);
      }
      return true;
    },
  };
}
