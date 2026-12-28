/**
 * Interactive Controller & 2.4GHz USB Dongle Remapper Modal (Chrome 85 safe)
 *
 * Uses controller-native picker buttons (zero native <select>) for Layout
 * Preset and Rumble Motor Swap, plus interactive press-to-bind button capture
 * and D-pad Left/Right adjustable deadzone/rumble/speed sliders.
 */

import {
  LAYOUT_PRESETS,
  LOGICAL_BUTTONS,
  clonePreset,
  focusElementWithRing,
} from "../input/index.js";
import { updatePickerTriggerLabel } from "./picker.js";

const PRESET_OPTIONS = [
  { value: "standard", label: "Standard / Xbox" },
  { value: "razer-wolverine-24g", label: "Razer Wolverine V3 Pro (2.4GHz USB)" },
  { value: "playstation", label: "PlayStation (DualSense / DualShock)" },
  { value: "nintendo", label: "Nintendo (A↔B & X↔Y Swap)" },
];

const RUMBLE_SWAP_OPTIONS = [
  { value: "false", label: "Normal (Strong=Left, Weak=Right)" },
  { value: "true", label: "Swapped (L↔R)" },
];

function firstConnectedGamepad() {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return null;
  }
  try {
    const pads = navigator.getGamepads() || [];
    for (let i = 0; i < pads.length; i += 1) {
      if (pads[i] && pads[i].connected !== false) {
        return pads[i];
      }
    }
  } catch (_err) {}
  return null;
}

function presetDisplayLabel(presetId) {
  const found = PRESET_OPTIONS.find(function (o) { return o.value === presetId; });
  return found ? found.label : "Custom Remap";
}

function rumbleSwapDisplayLabel(swapped) {
  return swapped ? "Swapped (L↔R)" : "Normal (Strong=Left, Weak=Right)";
}

function updateRangeFill(el) {
  if (!el) return;
  const min = Number(el.min) || 0;
  const max = Number(el.max) || 100;
  const val = Number(el.value) || min;
  const pct = max > min ? Math.round(((val - min) / (max - min)) * 100) : 0;
  el.style.background =
    "linear-gradient(90deg, #387aff 0%, #387aff " +
    String(pct) +
    "%, #282e3c " +
    String(pct) +
    "%, #282e3c 100%)";
}

export function createRemapperModal(options) {
  const opts = options || {};
  const rootEl = opts.rootEl;
  const profileStore = opts.profileStore;
  const picker = opts.picker;
  const onCloseCallback = opts.onClose || function () {};
  const onCaptureStateChange = opts.onCaptureStateChange || function () {};

  let isOpen = false;
  let activeGamepadId = "default";
  let profile = null;
  let capturingKey = null;
  let captureTimer = null;
  let baselinePressed = {};

  function stopCapture() {
    capturingKey = null;
    if (captureTimer !== null) {
      window.clearInterval(captureTimer);
      captureTimer = null;
    }
    onCaptureStateChange(false);
  }

  function startCapture(logicalKey) {
    stopCapture();
    capturingKey = logicalKey;
    onCaptureStateChange(true);
    baselinePressed = {};

    const initialPad = firstConnectedGamepad();
    if (initialPad && initialPad.buttons) {
      for (let i = 0; i < initialPad.buttons.length; i += 1) {
        const b = initialPad.buttons[i];
        if (b && (b.pressed || b.value > 0.5)) {
          baselinePressed[i] = true;
        }
      }
    }
    render();

    captureTimer = window.setInterval(function () {
      const pad = firstConnectedGamepad();
      if (!pad || !pad.buttons) return;
      for (let i = 0; i < pad.buttons.length; i += 1) {
        const b = pad.buttons[i];
        const pressed = Boolean(b && (b.pressed || b.value > 0.5));
        if (!pressed) {
          delete baselinePressed[i];
          continue;
        }
        if (pressed && !baselinePressed[i]) {
          profile.preset = "custom";
          profile.buttonMap[capturingKey] = i;
          profileStore.setProfile(activeGamepadId, profile);
          stopCapture();
          render();
          return;
        }
      }
    }, 16);
  }

  function saveAndRender() {
    profile = profileStore.setProfile(activeGamepadId, profile);
    render();
  }

  function render() {
    if (!rootEl || !profile) return;

    const idEl = rootEl.querySelector("#remap-controller-id");
    const presetBtn = rootEl.querySelector("#remap-preset-btn");
    const innerRange = rootEl.querySelector("#remap-inner-dz");
    const innerVal = rootEl.querySelector("#remap-inner-dz-val");
    const outerRange = rootEl.querySelector("#remap-outer-dz");
    const outerVal = rootEl.querySelector("#remap-outer-dz-val");
    const rumbleGain = rootEl.querySelector("#remap-rumble-gain");
    const rumbleVal = rootEl.querySelector("#remap-rumble-gain-val");
    const rumbleSwapBtn = rootEl.querySelector("#remap-rumble-swap-btn");
    const mouseSpeed = rootEl.querySelector("#remap-mouse-speed");
    const mouseSpeedVal = rootEl.querySelector("#remap-mouse-speed-val");
    const grid = rootEl.querySelector("#remap-buttons-grid");
    const hint = rootEl.querySelector("#remap-capture-hint");

    if (idEl) {
      idEl.textContent =
        activeGamepadId === "default"
          ? "No controller plugged in (editing default profile)"
          : activeGamepadId;
    }

    if (presetBtn) {
      updatePickerTriggerLabel(presetBtn, presetDisplayLabel(profile.preset));
    }
    if (rumbleSwapBtn) {
      updatePickerTriggerLabel(rumbleSwapBtn, rumbleSwapDisplayLabel(profile.rumbleSwap));
    }
    if (innerRange && innerVal) {
      innerRange.value = String(Math.round(profile.innerDeadzone * 100));
      innerVal.textContent = String(Math.round(profile.innerDeadzone * 100)) + "%";
      updateRangeFill(innerRange);
    }
    if (outerRange && outerVal) {
      outerRange.value = String(Math.round(profile.outerDeadzone * 100));
      outerVal.textContent = String(Math.round(profile.outerDeadzone * 100)) + "%";
      updateRangeFill(outerRange);
    }
    if (rumbleGain && rumbleVal) {
      rumbleGain.value = String(Math.round(profile.rumbleGain * 100));
      rumbleVal.textContent = String(Math.round(profile.rumbleGain * 100)) + "%";
      updateRangeFill(rumbleGain);
    }
    if (mouseSpeed && mouseSpeedVal) {
      mouseSpeed.value = String(Math.round(profile.stickMouseSpeed * 100));
      mouseSpeedVal.textContent = profile.stickMouseSpeed.toFixed(2) + "x";
      updateRangeFill(mouseSpeed);
    }

    if (hint) {
      if (capturingKey) {
        hint.textContent =
          "Listening for " + capturingKey + " — press any button on your controller (Back/Esc to cancel)…";
        hint.hidden = false;
      } else {
        hint.hidden = true;
      }
    }

    if (grid) {
      grid.innerHTML = "";
      LOGICAL_BUTTONS.forEach(function (def) {
        const btn = document.createElement("button");
        btn.type = "button";
        const isListening = capturingKey === def.key;
        btn.className = "remap-bind-btn focusable" + (isListening ? " is-listening" : "");
        const physicalIdx = profile.buttonMap[def.key];
        btn.innerHTML =
          '<span class="remap-bind-name"></span>' +
          '<span class="remap-bind-idx"></span>';
        btn.querySelector(".remap-bind-name").textContent = def.label;
        btn.querySelector(".remap-bind-idx").textContent = isListening
          ? "Press…"
          : "Btn #" + String(physicalIdx);
        btn.addEventListener("click", function () {
          if (capturingKey === def.key) {
            stopCapture();
            render();
          } else {
            startCapture(def.key);
          }
        });
        grid.appendChild(btn);
      });
    }
  }

  function wireControls() {
    if (!rootEl) return;
    const presetBtn = rootEl.querySelector("#remap-preset-btn");
    const innerRange = rootEl.querySelector("#remap-inner-dz");
    const outerRange = rootEl.querySelector("#remap-outer-dz");
    const rumbleGain = rootEl.querySelector("#remap-rumble-gain");
    const rumbleSwapBtn = rootEl.querySelector("#remap-rumble-swap-btn");
    const mouseSpeed = rootEl.querySelector("#remap-mouse-speed");
    const resetBtn = rootEl.querySelector("#remap-reset-btn");
    const closeBtn = rootEl.querySelector("#remap-close-btn");

    if (presetBtn && picker) {
      presetBtn.addEventListener("click", function () {
        picker.open({
          title: "Controller Layout Preset",
          triggerEl: presetBtn,
          value: LAYOUT_PRESETS[profile.preset] ? profile.preset : "standard",
          options: PRESET_OPTIONS,
          onSelect: function (val) {
            if (LAYOUT_PRESETS[val]) {
              profile = clonePreset(val);
              saveAndRender();
            }
          },
        });
      });
    }
    if (rumbleSwapBtn && picker) {
      rumbleSwapBtn.addEventListener("click", function () {
        picker.open({
          title: "Rumble Motor Swap (L↔R)",
          triggerEl: rumbleSwapBtn,
          value: String(Boolean(profile.rumbleSwap)),
          options: RUMBLE_SWAP_OPTIONS,
          onSelect: function (val) {
            profile.rumbleSwap = val === "true";
            saveAndRender();
          },
        });
      });
    }
    if (innerRange) {
      innerRange.addEventListener("input", function () {
        profile.innerDeadzone = Number(innerRange.value) / 100;
        profile = profileStore.setProfile(activeGamepadId, profile);
        const valEl = rootEl.querySelector("#remap-inner-dz-val");
        if (valEl) valEl.textContent = String(Math.round(profile.innerDeadzone * 100)) + "%";
        updateRangeFill(innerRange);
      });
    }
    if (outerRange) {
      outerRange.addEventListener("input", function () {
        profile.outerDeadzone = Number(outerRange.value) / 100;
        profile = profileStore.setProfile(activeGamepadId, profile);
        const valEl = rootEl.querySelector("#remap-outer-dz-val");
        if (valEl) valEl.textContent = String(Math.round(profile.outerDeadzone * 100)) + "%";
        updateRangeFill(outerRange);
      });
    }
    if (rumbleGain) {
      rumbleGain.addEventListener("input", function () {
        profile.rumbleGain = Number(rumbleGain.value) / 100;
        profile = profileStore.setProfile(activeGamepadId, profile);
        const valEl = rootEl.querySelector("#remap-rumble-gain-val");
        if (valEl) valEl.textContent = String(Math.round(profile.rumbleGain * 100)) + "%";
        updateRangeFill(rumbleGain);
      });
    }
    if (mouseSpeed) {
      mouseSpeed.addEventListener("input", function () {
        profile.stickMouseSpeed = Number(mouseSpeed.value) / 100;
        profile = profileStore.setProfile(activeGamepadId, profile);
        const valEl = rootEl.querySelector("#remap-mouse-speed-val");
        if (valEl) valEl.textContent = profile.stickMouseSpeed.toFixed(2) + "x";
        updateRangeFill(mouseSpeed);
      });
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        stopCapture();
        profile = profileStore.resetProfile(activeGamepadId);
        render();
      });
    }
    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        close();
      });
    }
  }

  function open() {
    const pad = firstConnectedGamepad();
    activeGamepadId = pad && pad.id ? pad.id : "default";
    profile = profileStore.getProfile(activeGamepadId);
    isOpen = true;
    stopCapture();
    render();
    if (rootEl) {
      rootEl.hidden = false;
      const presetBtn = rootEl.querySelector("#remap-preset-btn");
      if (presetBtn) focusElementWithRing(presetBtn);
    }
  }

  function close() {
    if (!isOpen) return;
    stopCapture();
    isOpen = false;
    if (rootEl) {
      rootEl.hidden = true;
    }
    onCloseCallback();
  }

  wireControls();

  return {
    open: open,
    close: close,
    isOpen: function () { return isOpen; },
    isCapturing: function () { return Boolean(capturingKey); },
    cancelCapture: function () {
      if (capturingKey) {
        stopCapture();
        render();
        return true;
      }
      return false;
    },
  };
}
