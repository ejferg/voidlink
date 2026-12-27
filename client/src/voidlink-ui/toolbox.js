/**
 * VoidLink 10-Foot Controller-Driven Toolbox / Expanded Settings Drawer (Chrome 85 safe)
 *
 * Uses controller-native picker buttons (zero native <select>) for Bitrate and
 * Vibepollo Pacing Mode so pressing A / Enter opens a trapped option list and
 * pressing B / Escape cancels only the picker without closing the Toolbox.
 */

import { focusElementWithRing } from "../input/index.js";
import { updatePickerTriggerLabel } from "./picker.js";

const FAVORITES_KEY = "voidlink.tizen.toolbox.favorites.v1";
const DEFAULT_FAVORITES = ["idr", "stick-mouse", "hud", "remapper"];

const TOOLBOX_ACTIONS = [
  { id: "idr", label: "Instant IDR / Resync", shortLabel: "IDR Resync" },
  { id: "stick-mouse", label: "Controller Stick-Mouse", shortLabel: "Stick-Mouse" },
  { id: "hud", label: "1 Hz Telemetry HUD", shortLabel: "Stats HUD" },
  { id: "gamepad-overlay", label: "Gamepad Visual Overlay", shortLabel: "Gamepad HUD" },
  { id: "remapper", label: "Controller & 2.4GHz Remapper", shortLabel: "Remapper" },
  { id: "disconnect", label: "Disconnect (Keep Running)", shortLabel: "Disconnect" },
  { id: "quit", label: "Quit Host App", shortLabel: "Quit App" },
];

const SESSION_PRESETS = [
  { id: "1080p60", label: "1080p60", resolution: "1920x1080", fps: 60, bitrateKbps: 25000 },
  { id: "4k60", label: "4K60", resolution: "3840x2160", fps: 60, bitrateKbps: 60000 },
  { id: "4k120", label: "4K120", resolution: "3840x2160", fps: 120, bitrateKbps: 100000 },
];

const BITRATE_STEPS = [15000, 20000, 25000, 30000, 40000, 50000, 60000, 80000, 100000, 120000];

const PACING_OPTIONS = [
  { value: "latency", label: "latency (Lowest)" },
  { value: "balanced", label: "balanced (Queue)" },
  { value: "smoothness", label: "smoothness (TV)" },
];

export function createVoidLinkToolbox(options) {
  const opts = options || {};
  const storage = opts.storage || (typeof window !== "undefined" ? window.localStorage : null);
  const rootEl = opts.rootEl;
  const picker = opts.picker;

  let favorites = loadFavorites();
  let isOpen = false;
  let draftConfig = {
    resolution: "1920x1080",
    fps: 60,
    hdr: false,
    bitrateKbps: 30000,
    videoPacingMode: "latency",
  };
  let runtimeState = {
    stickMouse: false,
    showHud: false,
    showGamepadOverlay: false,
    appTitle: "Stream",
    transportLabel: "Vibepollo Native",
    hdrSupported: true,
    maxBitrateKbps: 120000,
  };

  function loadFavorites() {
    try {
      const raw = storage ? storage.getItem(FAVORITES_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.filter(function (id) {
            return TOOLBOX_ACTIONS.some(function (a) { return a.id === id; });
          });
        }
      }
    } catch (_err) {}
    return DEFAULT_FAVORITES.slice();
  }

  function saveFavorites() {
    try {
      if (storage) {
        storage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
      }
    } catch (_err) {}
  }

  function toggleFavorite(actionId) {
    const idx = favorites.indexOf(actionId);
    if (idx >= 0) {
      favorites.splice(idx, 1);
    } else {
      favorites.push(actionId);
    }
    saveFavorites();
    render();
  }

  function runAction(actionId) {
    if (actionId === "idr" && opts.onRequestIdr) opts.onRequestIdr();
    else if (actionId === "stick-mouse" && opts.onToggleStickMouse) opts.onToggleStickMouse();
    else if (actionId === "hud" && opts.onToggleHud) opts.onToggleHud();
    else if (actionId === "gamepad-overlay" && opts.onToggleGamepadOverlay) opts.onToggleGamepadOverlay();
    else if (actionId === "remapper" && opts.onOpenRemapper) opts.onOpenRemapper();
    else if (actionId === "disconnect" && opts.onDisconnect) opts.onDisconnect();
    else if (actionId === "quit" && opts.onQuitHostApp) opts.onQuitHostApp();
  }

  function actionBadgeText(actionId) {
    if (actionId === "stick-mouse") return runtimeState.stickMouse ? "ON" : "OFF";
    if (actionId === "hud") return runtimeState.showHud ? "ON" : "OFF";
    if (actionId === "gamepad-overlay") return runtimeState.showGamepadOverlay ? "ON" : "OFF";
    return "";
  }

  function allowedBitrates() {
    const list = BITRATE_STEPS.filter(function (b) {
      return b <= runtimeState.maxBitrateKbps;
    });
    return list.length > 0 ? list : [15000, 20000, 30000, 50000];
  }

  function pacingLabel(value) {
    const found = PACING_OPTIONS.find(function (o) { return o.value === value; });
    return found ? found.label : "latency (Lowest)";
  }

  function render() {
    if (!rootEl) return;
    const favRow = rootEl.querySelector("#tb-favorites-row");
    const actionsList = rootEl.querySelector("#tb-actions-list");
    const presetsRow = rootEl.querySelector("#tb-presets-row");
    const hdrBtn = rootEl.querySelector("#tb-hdr-toggle");
    const bitrateBtn = rootEl.querySelector("#tb-bitrate-btn");
    const pacingBtn = rootEl.querySelector("#tb-pacing-btn");
    const subtitle = rootEl.querySelector("#tb-subtitle");

    if (subtitle) {
      subtitle.textContent =
        runtimeState.appTitle + " • " + runtimeState.transportLabel;
    }

    if (favRow) {
      favRow.innerHTML = "";
      favorites.forEach(function (favId) {
        const def = TOOLBOX_ACTIONS.find(function (a) { return a.id === favId; });
        if (!def) return;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "tb-fav-pill focusable";
        if (
          (favId === "stick-mouse" && runtimeState.stickMouse) ||
          (favId === "hud" && runtimeState.showHud) ||
          (favId === "gamepad-overlay" && runtimeState.showGamepadOverlay)
        ) {
          btn.className += " is-active";
        }
        if (favId === "quit" || favId === "disconnect") btn.className += " is-danger";
        const badge = actionBadgeText(favId);
        btn.textContent = badge ? def.shortLabel + ": " + badge : def.shortLabel;
        btn.addEventListener("click", function () {
          runAction(favId);
        });
        favRow.appendChild(btn);
      });
    }

    if (actionsList) {
      actionsList.innerHTML = "";
      TOOLBOX_ACTIONS.forEach(function (def) {
        if (def.id === "disconnect" || def.id === "quit") return;
        const row = document.createElement("div");
        row.className = "tb-action-row";

        const mainBtn = document.createElement("button");
        mainBtn.type = "button";
        mainBtn.className = "tb-action-btn focusable";
        const badge = actionBadgeText(def.id);
        mainBtn.innerHTML =
          '<span class="tb-action-label"></span>' +
          (badge ? '<span class="tb-pill-badge"></span>' : "");
        mainBtn.querySelector(".tb-action-label").textContent = def.label;
        if (badge) {
          const badgeEl = mainBtn.querySelector(".tb-pill-badge");
          badgeEl.textContent = badge;
          if (badge === "ON") badgeEl.className += " is-on";
        }
        mainBtn.addEventListener("click", function () {
          runAction(def.id);
        });

        const starBtn = document.createElement("button");
        starBtn.type = "button";
        const pinned = favorites.indexOf(def.id) !== -1;
        starBtn.className = "tb-star-btn focusable" + (pinned ? " is-pinned" : "");
        starBtn.title = pinned ? "Unpin from Quick Favorites" : "Pin to Quick Favorites";
        starBtn.textContent = pinned ? "★" : "☆";
        starBtn.addEventListener("click", function () {
          toggleFavorite(def.id);
        });

        row.appendChild(mainBtn);
        row.appendChild(starBtn);
        actionsList.appendChild(row);
      });
    }

    if (presetsRow) {
      presetsRow.innerHTML = "";
      SESSION_PRESETS.forEach(function (preset) {
        const btn = document.createElement("button");
        btn.type = "button";
        const active =
          draftConfig.resolution === preset.resolution &&
          Number(draftConfig.fps) === preset.fps;
        btn.className = "tb-preset-btn focusable" + (active ? " is-active" : "");
        btn.textContent = preset.label;
        btn.addEventListener("click", function () {
          draftConfig.resolution = preset.resolution;
          draftConfig.fps = preset.fps;
          draftConfig.bitrateKbps = Math.min(preset.bitrateKbps, runtimeState.maxBitrateKbps);
          render();
        });
        presetsRow.appendChild(btn);
      });
    }

    if (hdrBtn) {
      hdrBtn.disabled = !runtimeState.hdrSupported;
      hdrBtn.className =
        "tb-preset-btn focusable" + (draftConfig.hdr && runtimeState.hdrSupported ? " is-active" : "");
      hdrBtn.textContent = runtimeState.hdrSupported
        ? "HDR10: " + (draftConfig.hdr ? "ON" : "OFF")
        : "HDR10: N/A";
    }

    const allowed = allowedBitrates();
    if (allowed.indexOf(Number(draftConfig.bitrateKbps)) === -1) {
      draftConfig.bitrateKbps = allowed[Math.min(allowed.length - 1, 3)];
    }
    if (bitrateBtn) {
      updatePickerTriggerLabel(bitrateBtn, String(draftConfig.bitrateKbps / 1000) + " Mbps");
    }
    if (pacingBtn) {
      updatePickerTriggerLabel(pacingBtn, pacingLabel(draftConfig.videoPacingMode));
    }
  }

  function wireStaticControls() {
    if (!rootEl) return;
    const resumeBtn = rootEl.querySelector("#tb-resume-btn");
    const hdrBtn = rootEl.querySelector("#tb-hdr-toggle");
    const bitrateBtn = rootEl.querySelector("#tb-bitrate-btn");
    const pacingBtn = rootEl.querySelector("#tb-pacing-btn");
    const applyBtn = rootEl.querySelector("#tb-apply-reconnect-btn");
    const disconnectBtn = rootEl.querySelector("#tb-disconnect-btn");
    const quitBtn = rootEl.querySelector("#tb-quit-host-btn");

    if (resumeBtn) {
      resumeBtn.addEventListener("click", function () {
        close();
      });
    }
    if (hdrBtn) {
      hdrBtn.addEventListener("click", function () {
        if (!runtimeState.hdrSupported) return;
        draftConfig.hdr = !draftConfig.hdr;
        render();
      });
    }
    if (bitrateBtn && picker) {
      bitrateBtn.addEventListener("click", function () {
        const optsList = allowedBitrates().map(function (kbps) {
          return { value: String(kbps), label: String(kbps / 1000) + " Mbps" };
        });
        picker.open({
          title: "Bitrate (Applies on Reconnect)",
          triggerEl: bitrateBtn,
          value: String(draftConfig.bitrateKbps),
          options: optsList,
          onSelect: function (val) {
            draftConfig.bitrateKbps = Number(val) || 30000;
            updatePickerTriggerLabel(bitrateBtn, String(draftConfig.bitrateKbps / 1000) + " Mbps");
          },
        });
      });
    }
    if (pacingBtn && picker) {
      pacingBtn.addEventListener("click", function () {
        picker.open({
          title: "Vibepollo Pacing Mode",
          triggerEl: pacingBtn,
          value: draftConfig.videoPacingMode || "latency",
          options: PACING_OPTIONS,
          onSelect: function (val) {
            draftConfig.videoPacingMode = String(val);
            updatePickerTriggerLabel(pacingBtn, pacingLabel(draftConfig.videoPacingMode));
          },
        });
      });
    }
    if (applyBtn) {
      applyBtn.addEventListener("click", function () {
        if (opts.onApplyReconnect) {
          opts.onApplyReconnect(Object.assign({}, draftConfig));
        }
      });
    }
    if (disconnectBtn) {
      disconnectBtn.addEventListener("click", function () {
        runAction("disconnect");
      });
    }
    if (quitBtn) {
      quitBtn.addEventListener("click", function () {
        runAction("quit");
      });
    }
  }

  function open(configSnapshot, stateSnapshot) {
    if (configSnapshot) {
      draftConfig = Object.assign({}, draftConfig, configSnapshot);
    }
    if (stateSnapshot) {
      runtimeState = Object.assign({}, runtimeState, stateSnapshot);
    }
    isOpen = true;
    render();
    if (rootEl) {
      rootEl.hidden = false;
      const firstBtn = rootEl.querySelector(".tb-fav-pill, #tb-resume-btn");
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
