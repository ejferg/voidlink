/**
 * Per-Controller Profile & 2.4GHz USB Dongle Remapper Store (Chrome 85 safe)
 *
 * Persists custom button/axis mappings, inner/outer stick deadzones, rumble
 * gain & L/R motor swap, and stick-mouse velocity speed keyed by `gamepad.id`.
 * Includes tailored presets for:
 *  - Standard / Xbox
 *  - Razer Wolverine V3 Pro 8K PC (2.4GHz USB dongle on Samsung TV)
 *  - PlayStation DualSense / DualShock
 *  - Nintendo (A<->B & X<->Y physical swap)
 */

const STORAGE_KEY = "voidlink.tizen.gamepad-profiles.v1";

export const LOGICAL_BUTTONS = [
  { key: "A", label: "A / Cross", defaultIndex: 0 },
  { key: "B", label: "B / Circle", defaultIndex: 1 },
  { key: "X", label: "X / Square", defaultIndex: 2 },
  { key: "Y", label: "Y / Triangle", defaultIndex: 3 },
  { key: "LB", label: "LB / L1", defaultIndex: 4 },
  { key: "RB", label: "RB / R1", defaultIndex: 5 },
  { key: "LT", label: "LT / L2 (Trigger)", defaultIndex: 6 },
  { key: "RT", label: "RT / R2 (Trigger)", defaultIndex: 7 },
  { key: "BACK", label: "Back / View / Share", defaultIndex: 8 },
  { key: "START", label: "Start / Menu / Options", defaultIndex: 9 },
  { key: "LEFT_STICK", label: "L3 (Left Stick Click)", defaultIndex: 10 },
  { key: "RIGHT_STICK", label: "R3 (Right Stick Click)", defaultIndex: 11 },
  { key: "DPAD_UP", label: "D-Pad Up", defaultIndex: 12 },
  { key: "DPAD_DOWN", label: "D-Pad Down", defaultIndex: 13 },
  { key: "DPAD_LEFT", label: "D-Pad Left", defaultIndex: 14 },
  { key: "DPAD_RIGHT", label: "D-Pad Right", defaultIndex: 15 },
  { key: "GUIDE", label: "Guide / Home", defaultIndex: 16 },
];

export const LAYOUT_PRESETS = {
  standard: {
    id: "standard",
    label: "Standard / Xbox",
    buttonMap: {
      A: 0, B: 1, X: 2, Y: 3,
      LB: 4, RB: 5, LT: 6, RT: 7,
      BACK: 8, START: 9, LEFT_STICK: 10, RIGHT_STICK: 11,
      DPAD_UP: 12, DPAD_DOWN: 13, DPAD_LEFT: 14, DPAD_RIGHT: 15,
      GUIDE: 16,
    },
    axisMap: { lsX: 0, lsY: 1, rsX: 2, rsY: 3, invertLsY: false, invertRsY: false },
    innerDeadzone: 0.08,
    outerDeadzone: 0.98,
    rumbleGain: 1.0,
    rumbleSwap: false,
    stickMouseSpeed: 1.0,
    stickMouseStick: "both",
  },
  "razer-wolverine-24g": {
    id: "razer-wolverine-24g",
    label: "Razer Wolverine V3 Pro (2.4GHz USB)",
    buttonMap: {
      A: 0, B: 1, X: 2, Y: 3,
      LB: 4, RB: 5, LT: 6, RT: 7,
      BACK: 8, START: 9, LEFT_STICK: 10, RIGHT_STICK: 11,
      DPAD_UP: 12, DPAD_DOWN: 13, DPAD_LEFT: 14, DPAD_RIGHT: 15,
      GUIDE: 16,
    },
    axisMap: { lsX: 0, lsY: 1, rsX: 2, rsY: 3, invertLsY: false, invertRsY: false },
    innerDeadzone: 0.05,
    outerDeadzone: 0.98,
    rumbleGain: 1.0,
    rumbleSwap: false,
    stickMouseSpeed: 1.15,
    stickMouseStick: "both",
  },
  playstation: {
    id: "playstation",
    label: "PlayStation (DualSense / DualShock)",
    buttonMap: {
      A: 0, B: 1, X: 2, Y: 3,
      LB: 4, RB: 5, LT: 6, RT: 7,
      BACK: 8, START: 9, LEFT_STICK: 10, RIGHT_STICK: 11,
      DPAD_UP: 12, DPAD_DOWN: 13, DPAD_LEFT: 14, DPAD_RIGHT: 15,
      GUIDE: 16,
    },
    axisMap: { lsX: 0, lsY: 1, rsX: 2, rsY: 3, invertLsY: false, invertRsY: false },
    innerDeadzone: 0.07,
    outerDeadzone: 0.98,
    rumbleGain: 1.0,
    rumbleSwap: false,
    stickMouseSpeed: 1.0,
    stickMouseStick: "both",
  },
  nintendo: {
    id: "nintendo",
    label: "Nintendo (A/B & X/Y Swap)",
    buttonMap: {
      A: 1, B: 0, X: 3, Y: 2,
      LB: 4, RB: 5, LT: 6, RT: 7,
      BACK: 8, START: 9, LEFT_STICK: 10, RIGHT_STICK: 11,
      DPAD_UP: 12, DPAD_DOWN: 13, DPAD_LEFT: 14, DPAD_RIGHT: 15,
      GUIDE: 16,
    },
    axisMap: { lsX: 0, lsY: 1, rsX: 2, rsY: 3, invertLsY: false, invertRsY: false },
    innerDeadzone: 0.08,
    outerDeadzone: 0.98,
    rumbleGain: 1.0,
    rumbleSwap: false,
    stickMouseSpeed: 1.0,
    stickMouseStick: "both",
  },
};

export function detectDefaultPresetForId(gamepadId) {
  const lower = String(gamepadId || "").toLowerCase();
  if (lower.indexOf("razer") !== -1 || lower.indexOf("wolverine") !== -1 || lower.indexOf("1532") !== -1) {
    return "razer-wolverine-24g";
  }
  if (lower.indexOf("nintendo") !== -1 || lower.indexOf("switch") !== -1 || lower.indexOf("joy-con") !== -1 || lower.indexOf("057e") !== -1) {
    return "nintendo";
  }
  if (
    lower.indexOf("xbox") !== -1 ||
    lower.indexOf("045e") !== -1 ||
    lower.indexOf("microsoft") !== -1
  ) {
    return "standard";
  }
  if (
    lower.indexOf("playstation") !== -1 ||
    lower.indexOf("dualshock") !== -1 ||
    lower.indexOf("dualsense") !== -1 ||
    lower.indexOf("054c") !== -1 ||
    lower.indexOf("wireless controller") !== -1
  ) {
    return "playstation";
  }
  return "standard";
}

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function clonePreset(presetId) {
  const base = LAYOUT_PRESETS[presetId] || LAYOUT_PRESETS.standard;
  return {
    preset: base.id,
    buttonMap: Object.assign({}, base.buttonMap),
    axisMap: Object.assign({}, base.axisMap),
    innerDeadzone: base.innerDeadzone,
    outerDeadzone: base.outerDeadzone,
    rumbleGain: base.rumbleGain,
    rumbleSwap: base.rumbleSwap,
    stickMouseSpeed: base.stickMouseSpeed,
    stickMouseStick: base.stickMouseStick,
  };
}

export function normalizeProfile(raw, gamepadId) {
  const fallbackPreset = detectDefaultPresetForId(gamepadId);
  const presetId =
    raw && typeof raw.preset === "string" && LAYOUT_PRESETS[raw.preset]
      ? raw.preset
      : fallbackPreset;
  const base = clonePreset(presetId);
  if (!raw || typeof raw !== "object") {
    return base;
  }
  const mergedButtons = Object.assign({}, base.buttonMap);
  if (raw.buttonMap && typeof raw.buttonMap === "object") {
    for (let i = 0; i < LOGICAL_BUTTONS.length; i += 1) {
      const k = LOGICAL_BUTTONS[i].key;
      const idx = raw.buttonMap[k];
      if (typeof idx === "number" && isFinite(idx) && idx >= 0 && idx < 32) {
        mergedButtons[k] = Math.floor(idx);
      }
    }
  }
  const mergedAxes = Object.assign({}, base.axisMap);
  if (raw.axisMap && typeof raw.axisMap === "object") {
    ["lsX", "lsY", "rsX", "rsY"].forEach(function (axisKey) {
      const idx = raw.axisMap[axisKey];
      if (typeof idx === "number" && isFinite(idx) && idx >= 0 && idx < 16) {
        mergedAxes[axisKey] = Math.floor(idx);
      }
    });
    if (typeof raw.axisMap.invertLsY === "boolean") {
      mergedAxes.invertLsY = raw.axisMap.invertLsY;
    }
    if (typeof raw.axisMap.invertRsY === "boolean") {
      mergedAxes.invertRsY = raw.axisMap.invertRsY;
    }
  }

  return {
    preset: raw.preset === "custom" ? "custom" : presetId,
    buttonMap: mergedButtons,
    axisMap: mergedAxes,
    innerDeadzone: clamp(raw.innerDeadzone, 0, 0.35, base.innerDeadzone),
    outerDeadzone: clamp(raw.outerDeadzone, 0.6, 1.0, base.outerDeadzone),
    rumbleGain: clamp(raw.rumbleGain, 0, 1.0, base.rumbleGain),
    rumbleSwap: Boolean(raw.rumbleSwap),
    stickMouseSpeed: clamp(raw.stickMouseSpeed, 0.3, 2.5, base.stickMouseSpeed),
    stickMouseStick:
      raw.stickMouseStick === "left" || raw.stickMouseStick === "right"
        ? raw.stickMouseStick
        : "both",
  };
}

export function applyDeadzoneRange(value, innerDeadzone, outerDeadzone) {
  const inner = clamp(innerDeadzone, 0, 0.45, 0.08);
  const outer = Math.max(inner + 0.05, clamp(outerDeadzone, 0.5, 1.0, 0.98));
  const abs = Math.abs(value);
  if (abs <= inner) return 0;
  if (abs >= outer) return value < 0 ? -1 : 1;
  const scaled = (abs - inner) / (outer - inner);
  return value < 0 ? -scaled : scaled;
}

export function createGamepadProfileStore(storage, options) {
  const opts = options || {};
  const storageKey =
    typeof opts.storageKey === "string" && opts.storageKey.trim()
      ? opts.storageKey.trim()
      : STORAGE_KEY;
  const backing = storage || (typeof window !== "undefined" ? window.localStorage : null);
  let profilesById = {};
  let version = 1;

  function load() {
    profilesById = {};
    try {
      const raw = backing ? backing.getItem(storageKey) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          profilesById = parsed;
        }
      }
    } catch (_err) {
      profilesById = {};
    }
  }

  function save() {
    version += 1;
    try {
      if (backing) {
        backing.setItem(storageKey, JSON.stringify(profilesById));
      }
    } catch (_err) {}
  }

  function getProfile(gamepadId) {
    const key = String(gamepadId || "default");
    return normalizeProfile(profilesById[key], key);
  }

  function setProfile(gamepadId, profile) {
    const key = String(gamepadId || "default");
    profilesById[key] = normalizeProfile(profile, key);
    save();
    return profilesById[key];
  }

  function resetProfile(gamepadId) {
    const key = String(gamepadId || "default");
    delete profilesById[key];
    save();
    return getProfile(key);
  }

  function getVersion() {
    return version;
  }

  load();

  return {
    load: load,
    getProfile: getProfile,
    setProfile: setProfile,
    resetProfile: resetProfile,
    getVersion: getVersion,
  };
}
