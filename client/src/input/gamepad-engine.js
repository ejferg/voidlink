/**
 * Unified 120 Hz Gamepad & Input Engine supporting:
 *  - Vibepollo Native WebRTC ("input" DataChannel, Limelight bitmask, int16 sticks,
 *    uint8 triggers, gamepad_feedback rumble, mouse/keyboard messages)
 *  - WS Gateway v1 / Direct v2 ("control" + "gamepad" DataChannels, protocol v2)
 *
 * Strictly Chrome 85–compatible (no Object.hasOwn, Array.at, or private fields).
 */

const POLL_INTERVAL_MS = 1000 / 120;
const VIBEPOLLO_HEARTBEAT_MS = 500;
const WS_KEEPALIVE_MS = 250;
const CHORD_HOLD_MS = 750;
const DEFAULT_DEADZONE = 0.08;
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

const LIMELIGHT_STANDARD_MAP = [
  [0, LIMELIGHT_BUTTONS.A],
  [1, LIMELIGHT_BUTTONS.B],
  [2, LIMELIGHT_BUTTONS.X],
  [3, LIMELIGHT_BUTTONS.Y],
  [4, LIMELIGHT_BUTTONS.LB],
  [5, LIMELIGHT_BUTTONS.RB],
  [8, LIMELIGHT_BUTTONS.BACK],
  [9, LIMELIGHT_BUTTONS.START],
  [10, LIMELIGHT_BUTTONS.LEFT_STICK],
  [11, LIMELIGHT_BUTTONS.RIGHT_STICK],
  [12, LIMELIGHT_BUTTONS.DPAD_UP],
  [13, LIMELIGHT_BUTTONS.DPAD_DOWN],
  [14, LIMELIGHT_BUTTONS.DPAD_LEFT],
  [15, LIMELIGHT_BUTTONS.DPAD_RIGHT],
  [16, LIMELIGHT_BUTTONS.GUIDE],
  [17, LIMELIGHT_BUTTONS.MISC],
];

const WS_STANDARD_MAP = [
  [0, WS_GAMEPAD_BUTTONS.A],
  [1, WS_GAMEPAD_BUTTONS.B],
  [2, WS_GAMEPAD_BUTTONS.X],
  [3, WS_GAMEPAD_BUTTONS.Y],
  [4, WS_GAMEPAD_BUTTONS.LB],
  [5, WS_GAMEPAD_BUTTONS.RB],
  [8, WS_GAMEPAD_BUTTONS.BACK],
  [9, WS_GAMEPAD_BUTTONS.START],
  [10, WS_GAMEPAD_BUTTONS.LEFT_STICK],
  [11, WS_GAMEPAD_BUTTONS.RIGHT_STICK],
  [12, WS_GAMEPAD_BUTTONS.DPAD_UP],
  [13, WS_GAMEPAD_BUTTONS.DPAD_DOWN],
  [14, WS_GAMEPAD_BUTTONS.DPAD_LEFT],
  [15, WS_GAMEPAD_BUTTONS.DPAD_RIGHT],
  [16, WS_GAMEPAD_BUTTONS.GUIDE],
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

function applyDeadzone(value, deadzone) {
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  const scaled = Math.min(1, Math.max(0, (abs - deadzone) / (1 - deadzone)));
  return value < 0 ? -scaled : scaled;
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
  if (lower.indexOf("xbox") !== -1 || lower.indexOf("045e") !== -1 || lower.indexOf("microsoft") !== -1) {
    return 1; // Xbox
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

function computeButtonMask(gamepad, table, extraPlaystationTouchpad) {
  let mask = 0;
  for (let i = 0; i < table.length; i += 1) {
    if (readButtonPressed(gamepad, table[i][0])) {
      mask |= table[i][1];
    }
  }
  if (extraPlaystationTouchpad && gamepad.buttons && gamepad.buttons.length > 17) {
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

function triggerRumble(gamepad, strongMag, weakMag) {
  const actuator = gamepad && gamepad.vibrationActuator;
  if (!actuator || typeof actuator.playEffect !== "function") {
    return;
  }
  try {
    const res = actuator.playEffect("dual-rumble", {
      startDelay: 0,
      duration: RUMBLE_DURATION_MS,
      strongMagnitude: Math.min(1, Math.max(0, strongMag)),
      weakMagnitude: Math.min(1, Math.max(0, weakMag)),
    });
    if (res && typeof res.catch === "function") {
      res.catch(function () {});
    }
  } catch (_err) {
    // Ignore unsupported haptic implementations on TVs.
  }
}

export function createGamepadEngine(options) {
  const opts = options || {};
  const mode = opts.mode === "ws-gateway" ? "ws-gateway" : "vibepollo";
  const deadzone = typeof opts.deadzone === "number" ? opts.deadzone : DEFAULT_DEADZONE;
  const getInputChannel = opts.getInputChannel || function () { return null; };
  const getControlChannel = opts.getControlChannel || function () { return null; };
  const getGamepadChannel = opts.getGamepadChannel || function () { return null; };
  const isSuspended = opts.isSuspended || function () { return false; };
  const onToolboxChord = opts.onToolboxChord || function () {};
  const onActivity = opts.onActivity || function () {};
  const onControllerChange = opts.onControllerChange || function () {};

  let pollTimer = null;
  let running = false;
  let chordStartAt = 0;
  let chordFired = false;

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

  function pollOnce() {
    if (!running) return;
    const pads = getGamepadsSafe();
    const seen = {};
    const now = performance.now();
    let changedCount = false;

    for (let i = 0; i < pads.length; i += 1) {
      const pad = pads[i];
      if (!pad || pad.connected === false) continue;
      seen[pad.index] = true;

      let rec = tracked.get(pad.index);
      if (!rec) {
        const type = detectControllerType(pad.id);
        let supportedButtons = 0;
        for (let m = 0; m < LIMELIGHT_STANDARD_MAP.length; m += 1) {
          supportedButtons |= LIMELIGHT_STANDARD_MAP[m][1];
        }
        const capabilities = pad.buttons && pad.buttons.length > 6 ? 0x01 : 0;
        rec = {
          browserIndex: pad.index,
          slot: Math.min(15, tracked.size),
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
        };
        tracked.set(pad.index, rec);
        changedCount = true;
      }

      // Check Start + Select (buttons 9 + 8) chord to open stream menu/toolbox.
      const startHeld = readButtonPressed(pad, 9);
      const backHeld = readButtonPressed(pad, 8);
      if (startHeld && backHeld) {
        if (chordStartAt === 0) {
          chordStartAt = now;
        } else if (!chordFired && now - chordStartAt >= CHORD_HOLD_MS) {
          chordFired = true;
          onToolboxChord();
        }
      } else if (i === 0) {
        chordStartAt = 0;
        chordFired = false;
      }

      if (isSuspended()) {
        continue;
      }

      if (!rec.announced) {
        announceController(rec, pad);
      }
      if (!rec.announced) {
        continue;
      }

      if (mode === "vibepollo") {
        const snap = {
          buttons: computeButtonMask(pad, LIMELIGHT_STANDARD_MAP, rec.type === 2),
          lt: toUint8(readButtonValue(pad, 6)),
          rt: toUint8(readButtonValue(pad, 7)),
          lsX: toInt16(applyDeadzone(readAxis(pad, 0), deadzone)),
          lsY: toInt16(applyDeadzone(-readAxis(pad, 1), deadzone)),
          rsX: toInt16(applyDeadzone(readAxis(pad, 2), deadzone)),
          rsY: toInt16(applyDeadzone(-readAxis(pad, 3), deadzone)),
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
          buttons: computeButtonMask(pad, WS_STANDARD_MAP, false),
          lt: readButtonValue(pad, 6),
          rt: readButtonValue(pad, 7),
          lsX: applyDeadzone(readAxis(pad, 0), deadzone),
          lsY: applyDeadzone(readAxis(pad, 1), deadzone),
          rsX: applyDeadzone(readAxis(pad, 2), deadzone),
          rsY: applyDeadzone(readAxis(pad, 3), deadzone),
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

    // Remove unplugged controllers.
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
          triggerRumble(pad, strong, weak);
        }
      });
    } else if (message.type === "rumble") {
      const slot = Number(message.controllerId);
      const strong = Number(message.strongMagnitude) || 0;
      const weak = Number(message.weakMagnitude) || 0;
      tracked.forEach(function (rec) {
        if (rec.slot === slot) {
          const pad = pads.find(function (p) { return p && p.index === rec.browserIndex; });
          triggerRumble(pad, strong, weak);
        }
      });
    }
  }

  return {
    start: function () {
      if (running) return;
      running = true;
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
  };
}
