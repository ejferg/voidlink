/**
 * Compact Left Quick Settings Drawer (5 Live Essentials, Chrome 85 safe)
 *
 * Slides out over active video when selecting "Quick Settings" (Left wedge) on
 * the In-Stream Radial Menu:
 *  1. Telemetry HUD (One UI Capsule Switch)
 *  2. Bitrate (One UI Horizontal Step Slider, 10–120 Mbps)
 *  3. Pacing Mode (One UI Segmented Pill: Latency / Balanced / Smooth)
 *  4. Audio Mute (One UI Capsule Switch)
 *  5. Controller Profile (quick readout + Edit -> Remapper modal)
 *
 * Also provides an Instant IDR button in the header and shows "Apply & Reconnect"
 * automatically whenever Bitrate or Pacing Mode is modified.
 */

import {
  HIGH_BITRATE_NIC_HINT,
  HIGH_BITRATE_NIC_THRESHOLD_KBPS,
  findNearestBitrateIndex,
  getBitrateStepsKbps,
} from "@voidlink/core";
import { focusElementWithRing } from "../input/index.js";

function updateSliderFill(sliderEl) {
  if (!sliderEl) return;
  const min = Number(sliderEl.min) || 0;
  const max = Number(sliderEl.max) || 100;
  const val = Number(sliderEl.value) || min;
  const pct = max > min ? Math.round(((val - min) / (max - min)) * 100) : 0;
  sliderEl.style.background =
    "linear-gradient(90deg, #387aff 0%, #387aff " +
    String(pct) +
    "%, #282e3c " +
    String(pct) +
    "%, #282e3c 100%)";
}

export function createVoidLinkToolbox(options) {
  const opts = options || {};
  const rootEl = opts.rootEl;

  let isOpen = false;
  let initialBitrateKbps = 30000;
  let initialPacingMode = "latency";
  let draftConfig = {
    bitrateKbps: 30000,
    videoPacingMode: "latency",
  };
  let runtimeState = {
    showHud: false,
    audioMuted: false,
    profileLabel: "Standard / Xbox",
    appTitle: "Stream",
    transportLabel: "Vibepollo Native",
    maxBitrateKbps: 120000,
    bitratesKbps: null,
  };

  function getBitrateSteps() {
    return getBitrateStepsKbps({
      maxBitrateKbps: runtimeState.maxBitrateKbps,
      bitratesKbps: runtimeState.bitratesKbps || undefined,
    });
  }

  function hasReconnectChanges() {
    return (
      Number(draftConfig.bitrateKbps) !== Number(initialBitrateKbps) ||
      String(draftConfig.videoPacingMode) !== String(initialPacingMode)
    );
  }

  function render() {
    if (!rootEl) return;
    const subtitle = rootEl.querySelector("#qd-subtitle");
    const hudSwitch = rootEl.querySelector("#qd-hud-switch");
    const bitrateSlider = rootEl.querySelector("#qd-bitrate-slider");
    const bitrateVal = rootEl.querySelector("#qd-bitrate-val");
    const bitrateNicHint = rootEl.querySelector("#qd-bitrate-nic-hint");
    const muteSwitch = rootEl.querySelector("#qd-mute-switch");
    const profileLabel = rootEl.querySelector("#qd-profile-label");
    const applyBtn = rootEl.querySelector("#qd-apply-btn");

    if (subtitle) {
      subtitle.textContent = runtimeState.appTitle + " • " + runtimeState.transportLabel;
    }
    if (hudSwitch) {
      hudSwitch.setAttribute("aria-checked", runtimeState.showHud ? "true" : "false");
    }
    if (muteSwitch) {
      muteSwitch.setAttribute("aria-checked", runtimeState.audioMuted ? "true" : "false");
    }
    if (profileLabel) {
      profileLabel.textContent = runtimeState.profileLabel || "Standard / Xbox";
    }
    if (bitrateSlider) {
      const steps = getBitrateSteps();
      const idx = findNearestBitrateIndex(steps, draftConfig.bitrateKbps || 30000);
      const effectiveKbps = steps[idx];
      const curMbps = Math.round(effectiveKbps / 1000);
      bitrateSlider.min = "0";
      bitrateSlider.max = String(Math.max(0, steps.length - 1));
      bitrateSlider.step = "1";
      bitrateSlider.value = String(idx);
      updateSliderFill(bitrateSlider);
      if (bitrateVal) {
        bitrateVal.textContent = String(curMbps) + " Mbps";
      }
      if (bitrateNicHint) {
        bitrateNicHint.textContent = HIGH_BITRATE_NIC_HINT;
        bitrateNicHint.hidden = effectiveKbps <= HIGH_BITRATE_NIC_THRESHOLD_KBPS;
      }
    }

    const pacingButtons = rootEl.querySelectorAll('[data-qd-segment="videoPacingMode"] .oneui-seg-btn');
    for (let i = 0; i < pacingButtons.length; i += 1) {
      const btn = pacingButtons[i];
      const active = btn.getAttribute("data-value") === draftConfig.videoPacingMode;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    if (applyBtn) {
      applyBtn.hidden = !hasReconnectChanges();
    }
  }

  function wireStaticControls() {
    if (!rootEl) return;
    const idrBtn = rootEl.querySelector("#qd-idr-btn");
    const hudSwitch = rootEl.querySelector("#qd-hud-switch");
    const bitrateSlider = rootEl.querySelector("#qd-bitrate-slider");
    const bitrateVal = rootEl.querySelector("#qd-bitrate-val");
    const bitrateNicHint = rootEl.querySelector("#qd-bitrate-nic-hint");
    const muteSwitch = rootEl.querySelector("#qd-mute-switch");
    const profileBtn = rootEl.querySelector("#qd-profile-btn");
    const applyBtn = rootEl.querySelector("#qd-apply-btn");
    const resumeBtn = rootEl.querySelector("#qd-resume-btn");

    if (idrBtn) {
      idrBtn.addEventListener("click", function () {
        if (opts.onRequestIdr) opts.onRequestIdr();
      });
    }
    if (hudSwitch) {
      hudSwitch.addEventListener("click", function () {
        if (opts.onToggleHud) opts.onToggleHud();
      });
    }
    if (bitrateSlider) {
      bitrateSlider.addEventListener("input", function () {
        const steps = getBitrateSteps();
        const idx = Math.min(steps.length - 1, Math.max(0, Math.round(Number(bitrateSlider.value) || 0)));
        const kbps = steps[idx] || 30000;
        const mbps = Math.round(kbps / 1000);
        draftConfig.bitrateKbps = kbps;
        if (bitrateVal) bitrateVal.textContent = String(mbps) + " Mbps";
        if (bitrateNicHint) {
          bitrateNicHint.textContent = HIGH_BITRATE_NIC_HINT;
          bitrateNicHint.hidden = kbps <= HIGH_BITRATE_NIC_THRESHOLD_KBPS;
        }
        updateSliderFill(bitrateSlider);
        const apply = rootEl.querySelector("#qd-apply-btn");
        if (apply) apply.hidden = !hasReconnectChanges();
      });
    }
    const pacingButtons = rootEl.querySelectorAll('[data-qd-segment="videoPacingMode"] .oneui-seg-btn');
    for (let i = 0; i < pacingButtons.length; i += 1) {
      (function (btn) {
        btn.addEventListener("click", function () {
          draftConfig.videoPacingMode = btn.getAttribute("data-value") || "latency";
          render();
        });
      })(pacingButtons[i]);
    }
    if (muteSwitch) {
      muteSwitch.addEventListener("click", function () {
        if (opts.onToggleMute) opts.onToggleMute();
      });
    }
    if (profileBtn) {
      profileBtn.addEventListener("click", function () {
        if (opts.onOpenRemapper) opts.onOpenRemapper();
      });
    }
    if (applyBtn) {
      applyBtn.addEventListener("click", function () {
        if (opts.onApplyReconnect) {
          opts.onApplyReconnect(Object.assign({}, draftConfig));
        }
      });
    }
    if (resumeBtn) {
      resumeBtn.addEventListener("click", function () {
        close();
      });
    }
    rootEl.addEventListener("click", function (ev) {
      if (ev.target === rootEl) {
        close();
      }
    });
  }

  function open(configSnapshot, stateSnapshot) {
    if (configSnapshot) {
      draftConfig = Object.assign({}, draftConfig, configSnapshot);
      initialBitrateKbps = draftConfig.bitrateKbps;
      initialPacingMode = draftConfig.videoPacingMode;
    }
    if (stateSnapshot) {
      runtimeState = Object.assign({}, runtimeState, stateSnapshot);
    }
    isOpen = true;
    render();
    if (rootEl) {
      rootEl.hidden = false;
      const firstBtn = rootEl.querySelector("#qd-hud-switch, #qd-resume-btn");
      if (firstBtn) {
        focusElementWithRing(firstBtn);
      }
    }
    if (opts.onOpenChange) opts.onOpenChange(true);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    if (rootEl) {
      rootEl.hidden = true;
    }
    if (opts.onOpenChange) opts.onOpenChange(false);
  }

  function updateState(partial) {
    runtimeState = Object.assign({}, runtimeState, partial || {});
    if (isOpen) render();
  }

  wireStaticControls();

  return {
    open: open,
    close: close,
    isOpen: function () { return isOpen; },
    updateState: updateState,
  };
}
