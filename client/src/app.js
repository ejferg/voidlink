/**
 * VoidLink-Tizen — Main Application Controller
 * Samsung One UI Tizen 2026 × VoidLink TV Hybrid UI
 *
 * Primary Transport: Native Nonary/Vibepollo WebRTC (:47990 / LAN :47991 / Vite Proxy)
 * Secondary Transport: Moonlight WS 8000 (tsoas v1 / OpenstreamCo Direct v2)
 * Strictly Chrome 85–compatible for Samsung Tizen 6.5–10 TVs.
 */

import {
  BACKENDS,
  createCoverCache,
  createHostStore,
  createTransport,
} from "./transport/index.js";
import {
  clonePreset,
  createGamepadProfileStore,
  createRemoteCollisionGuard,
  createUiGamepadNavigator,
  focusElementWithRing,
} from "./input/index.js";
import {
  createGamepadVisualOverlay,
  createPcToolbox,
  createPickerController,
  createRadialMenu,
  createRemapperModal,
  createVoidLinkToolbox,
  updatePickerTriggerLabel,
} from "./voidlink-ui/index.js";

const PREFS_STORAGE_KEY = "voidlink.tizen.prefs.v2";
const BACK_KEY_CODES = [10009, 27, 461];

const DEFAULT_PREFS = {
  resolution: "1920x1080",
  fps: 60,
  codec: "hevc",
  hdr: false,
  bitrateKbps: 30000,
  videoPacingMode: "latency",
  queueLimitMs: 30,
  showHud: false,
  showGamepadOverlay: false,
  playAudioOnPc: false,
};

const HOST_BACKEND_OPTIONS = [
  { value: BACKENDS.VIBEPOLLO_NATIVE, label: "Vibepollo Native WebRTC (:47990 / LAN :47991)" },
  { value: BACKENDS.WS_GATEWAY, label: "WS 8000 Gateway / Direct v2 (tsoas / OpenstreamCo)" },
];

const MONITOR_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="2" y="3" width="20" height="14" rx="3"></rect>' +
  '<line x1="8" y1="21" x2="16" y2="21"></line>' +
  '<line x1="12" y1="17" x2="12" y2="21"></line>' +
  "</svg>";

const LOCK_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="4" y="11" width="16" height="10" rx="3"></rect>' +
  '<path d="M8 11V7a4 4 0 0 1 8 0v4"></path>' +
  "</svg>";

function findOptionLabel(options, value, fallback) {
  const str = String(value);
  for (let i = 0; i < options.length; i += 1) {
    if (String(options[i].value) === str) {
      return options[i].label;
    }
  }
  return fallback || str;
}

function updateSliderTrackFill(sliderEl) {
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

function getAppFallbackArtwork(app) {
  const titleLower = String((app && app.title) || "").toLowerCase();
  const rs = String((app && app.remoteSession) || "").toLowerCase();

  if (rs === "input" || titleLower.indexOf("remote input") !== -1) {
    return {
      tag: "Remote Input",
      svg:
        '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="18" y="10" width="28" height="44" rx="14"></rect>' +
        '<line x1="32" y1="10" x2="32" y2="26"></line>' +
        '<line x1="32" y1="18" x2="32" y2="23" stroke="#387aff" stroke-width="4"></line>' +
        "</svg>",
    };
  }
  if (rs === "monitor" || titleLower.indexOf("remote monitor") !== -1) {
    return {
      tag: "Remote Monitor",
      svg:
        '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="6" y="12" width="38" height="26" rx="5"></rect>' +
        '<rect x="20" y="24" width="38" height="26" rx="5" fill="#171a21"></rect>' +
        '<line x1="32" y1="54" x2="46" y2="54" stroke="#387aff" stroke-width="3"></line>' +
        "</svg>",
    };
  }
  if (titleLower.indexOf("desktop") !== -1) {
    return {
      tag: "Windows Desktop",
      svg:
        '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="8" y="12" width="48" height="34" rx="6"></rect>' +
        '<line x1="22" y1="54" x2="42" y2="54"></line>' +
        '<line x1="32" y1="46" x2="32" y2="54"></line>' +
        '<rect x="16" y="20" width="14" height="10" rx="2" fill="#387aff" stroke="none"></rect>' +
        "</svg>",
    };
  }
  if (titleLower.indexOf("steam") !== -1) {
    return {
      tag: "Steam",
      svg:
        '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M14 40a14 14 0 0 1 6-24h24a14 14 0 0 1 6 24l-4 6a6 6 0 0 1-9 1l-4-5H31l-4 5a6 6 0 0 1-9-1l-4-6Z"></path>' +
        '<circle cx="43" cy="27" r="2.5" fill="#387aff" stroke="none"></circle>' +
        '<circle cx="48" cy="31" r="2.5" fill="#387aff" stroke="none"></circle>' +
        '<line x1="18" y1="29" x2="26" y2="29"></line>' +
        '<line x1="22" y1="25" x2="22" y2="33"></line>' +
        "</svg>",
    };
  }
  if (titleLower.indexOf("playnite") !== -1) {
    return {
      tag: "Playnite",
      svg:
        '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<polygon points="22,14 50,32 22,50" fill="rgba(56,122,255,0.22)" stroke="#387aff"></polygon>' +
        "</svg>",
    };
  }
  return {
    tag: "Application",
    svg:
      '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="12" y="12" width="16" height="16" rx="4"></rect>' +
      '<rect x="36" y="12" width="16" height="16" rx="4" stroke="#387aff"></rect>' +
      '<rect x="12" y="36" width="16" height="16" rx="4"></rect>' +
      '<rect x="36" y="36" width="16" height="16" rx="4"></rect>' +
      "</svg>",
  };
}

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

function registerTizenKeys() {
  try {
    if (
      typeof tizen !== "undefined" &&
      tizen.tvinputdevice &&
      typeof tizen.tvinputdevice.registerKeyBatch === "function"
    ) {
      tizen.tvinputdevice.registerKeyBatch(["Back", "Return", "Info", "MediaPlayPause", "MediaStop"]);
    }
  } catch (_err) {}
}

function getStorage() {
  if (typeof window !== "undefined" && window.MoonlightStorage) {
    return window.MoonlightStorage;
  }
  return typeof window !== "undefined" ? window.localStorage : null;
}

function parseResolution(resStr) {
  const parts = String(resStr || "1920x1080").split("x");
  return {
    width: Number(parts[0]) || 1920,
    height: Number(parts[1]) || 1080,
  };
}

function createApp() {
  registerTizenKeys();

  const storage = getStorage();
  const hostStore = createHostStore(storage);
  const coverCache = createCoverCache();
  const profileStore = createGamepadProfileStore(storage);

  // DOM References
  const videoEl = document.getElementById("video");
  const homeScreen = document.getElementById("home-screen");
  const gatewayScreen = document.getElementById("gateway-screen");
  const applicationsScreen = document.getElementById("applications-screen");
  const settingsScreen = document.getElementById("settings-screen");
  const launchingScreen = document.getElementById("launching-screen");
  const streamingScreen = document.getElementById("streaming-screen");

  const topTitle = document.getElementById("top-title");
  const topBackButton = document.getElementById("top-back-button");
  const topBackLabel = document.getElementById("top-back-label");
  const topAddHostBtn = document.getElementById("top-add-host-btn");
  const settingsButton = document.getElementById("settings-button");
  const emptyAddHostBtn = document.getElementById("empty-add-host-btn");
  const controlHintsEl = document.getElementById("control-hints");

  const gatewayGrid = document.getElementById("gateway-grid");
  const gatewayEmptyState = document.getElementById("gateway-empty-state");
  const homeMessage = document.getElementById("home-message");
  const applicationsGrid = document.getElementById("applications-grid");
  const appsHostStatus = document.getElementById("apps-host-status");
  const toastRegion = document.getElementById("toast-region");
  const playbackPrompt = document.getElementById("playback-prompt");

  const launchingHeading = document.getElementById("launching-heading");
  const launchingApp = document.getElementById("launching-app");
  const launchingStatus = document.getElementById("launching-status");

  const hudStats = document.getElementById("hud-stats");
  const hudPath = document.getElementById("hud-path");
  const hudCodec = document.getElementById("hud-codec");
  const hudBitrate = document.getElementById("hud-bitrate");
  const hudRtt = document.getElementById("hud-rtt");
  const hudFps = document.getElementById("hud-fps");
  const hudDecode = document.getElementById("hud-decode");
  const hudPlayout = document.getElementById("hud-playout");
  const stickMouseBadge = document.getElementById("stick-mouse-badge");

  const quickDrawerEl = document.getElementById("quick-settings-drawer");
  const radialMenuEl = document.getElementById("radial-menu");
  const pcToolboxEl = document.getElementById("pc-toolbox-modal");
  const softKbModal = document.getElementById("soft-keyboard-dialog");
  const softKbInput = document.getElementById("soft-kb-input");
  const softKbCancel = document.getElementById("soft-kb-cancel");
  const softKbEnter = document.getElementById("soft-kb-enter");
  const softKbSend = document.getElementById("soft-kb-send");

  const remapperModalEl = document.getElementById("remapper-dialog");
  const pickerPopoverEl = document.getElementById("picker-popover");
  const gamepadOverlayEl = document.getElementById("gamepad-visual-overlay");

  const gamepadOverlay = createGamepadVisualOverlay(gamepadOverlayEl, {
    profileStore: profileStore,
  });

  // One UI Main Settings controls
  const bitrateSlider = document.getElementById("bitrate-slider");
  const bitrateSliderVal = document.getElementById("bitrate-slider-val");
  const queueLimitSlider = document.getElementById("queue-limit-slider");
  const queueLimitSliderVal = document.getElementById("queue-limit-slider-val");
  const hdrSwitch = document.getElementById("hdr-switch");
  const swapAbxySwitch = document.getElementById("swap-abxy-switch");
  const gamepadOverlaySwitch = document.getElementById("gamepad-overlay-switch");
  const hostAudioSwitch = document.getElementById("host-audio-switch");
  const openRemapperSettingsBtn = document.getElementById("open-remapper-settings-btn");

  const connHostName = document.getElementById("connection-gateway-name");
  const connHostAddr = document.getElementById("connection-gateway-address");
  const connBackend = document.getElementById("connection-sunshine-state");
  const connWebrtc = document.getElementById("connection-webrtc-state");
  const inputControllerName = document.getElementById("input-controller-name");

  // Host Editor Modal
  const hostModal = document.getElementById("host-editor-dialog");
  const hostModalHeading = document.getElementById("host-editor-heading");
  const hostBackendBtn = document.getElementById("host-backend-btn");
  const hostNameInput = document.getElementById("host-name-input");
  const hostUrlGroup = document.getElementById("host-url-group");
  const hostUrlInput = document.getElementById("host-url-input");
  const hostTokenGroup = document.getElementById("host-token-group");
  const hostTokenInput = document.getElementById("host-token-input");
  const hostWsGroup = document.getElementById("host-ws-group");
  const hostWsIpInput = document.getElementById("host-ws-ip-input");
  const hostWsPortInput = document.getElementById("host-ws-port-input");
  const hostModalError = document.getElementById("host-editor-error");
  const hostModalCancel = document.getElementById("host-editor-cancel");
  const hostModalSave = document.getElementById("host-editor-save");

  // Conflict Modal
  const conflictModal = document.getElementById("session-conflict-dialog");
  const conflictSummary = document.getElementById("conflict-summary");
  const conflictServerError = document.getElementById("conflict-server-error");
  const conflictCancelBtn = document.getElementById("conflict-cancel-btn");
  const conflictForceBtn = document.getElementById("conflict-force-btn");

  // Virtual Display Capture Locked Modal
  const displayLockModal = document.getElementById("display-lock-dialog");
  const displayLockSummary = document.getElementById("display-lock-summary");
  const displayLockError = document.getElementById("display-lock-error");
  const displayLockPermNote = document.getElementById("display-lock-perm-note");
  const displayLockCancelBtn = document.getElementById("display-lock-cancel-btn");
  const displayLockRestartBtn = document.getElementById("display-lock-restart-btn");

  // Pair Modal
  const pairModal = document.getElementById("gateway-pair-dialog");
  const pairPinDisplay = document.getElementById("pair-pin-display");
  const pairModalCancel = document.getElementById("gateway-pair-cancel");

  // State
  let prefs = loadPrefs();
  let currentView = "hosts";
  let previousView = "hosts";
  let activeSettingsCategory = "video";
  let activeHost = null;
  let activeTransport = null;
  let activeConnectionInfo = null;
  let activeApps = [];
  let activeStreamApp = null;
  let pendingConflictApp = null;
  let pendingDisplayLockApp = null;
  let isStreaming = false;
  let isLaunching = false;
  let stickMouseActive = false;
  let remapperCaptureActive = false;
  let editingHostId = null;
  let hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
  let activeHostMenuId = null;

  const picker = createPickerController(pickerPopoverEl);

  function loadPrefs() {
    try {
      const raw = storage ? storage.getItem(PREFS_STORAGE_KEY) : null;
      if (raw) {
        return Object.assign({}, DEFAULT_PREFS, JSON.parse(raw));
      }
      // Migrate v1 prefs if present
      const legacyRaw = storage ? storage.getItem("voidlink.tizen.prefs.v1") : null;
      if (legacyRaw) {
        return Object.assign({}, DEFAULT_PREFS, JSON.parse(legacyRaw));
      }
    } catch (_err) {}
    return Object.assign({}, DEFAULT_PREFS);
  }

  function savePrefs() {
    try {
      if (storage) {
        storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
      }
    } catch (_err) {}
  }

  function showToast(title, message, isError) {
    if (!toastRegion) return;
    const toast = document.createElement("div");
    toast.className = "toast" + (isError ? " is-error" : "");
    toast.innerHTML =
      '<div class="toast-content"><strong class="toast-title"></strong><span class="toast-message"></span></div>';
    toast.querySelector(".toast-title").textContent = title;
    toast.querySelector(".toast-message").textContent = message || "";
    toastRegion.appendChild(toast);
    window.setTimeout(function () {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 4200);
  }

  function setStatusMessage(text, isError) {
    if (!homeMessage) return;
    homeMessage.textContent = text || "";
    homeMessage.className = "inline-status" + (isError ? " error" : "");
  }

  function activeProfileLabel() {
    const pad = firstConnectedGamepad();
    const prof = profileStore.getProfile(pad ? pad.id : "default");
    if (!prof || !prof.preset) return "Standard / Xbox";
    if (prof.preset === "razer-wolverine-24g") return "Razer 2.4GHz";
    if (prof.preset === "playstation") return "PlayStation";
    if (prof.preset === "nintendo") return "Nintendo Swap";
    if (prof.preset === "custom") return "Custom Remap";
    return "Standard / Xbox";
  }

  function isOverlayOpen() {
    return (
      picker.isOpen() ||
      radialMenu.isOpen() ||
      quickDrawer.isOpen() ||
      pcToolbox.isOpen() ||
      !softKbModal.hidden ||
      remapperModal.isOpen() ||
      !hostModal.hidden ||
      !displayLockModal.hidden ||
      !conflictModal.hidden ||
      !pairModal.hidden
    );
  }

  const remoteGuard = createRemoteCollisionGuard({
    isStreaming: function () {
      return isStreaming && !isOverlayOpen();
    },
  });
  remoteGuard.install();

  const remapperModal = createRemapperModal({
    rootEl: remapperModalEl,
    profileStore: profileStore,
    picker: picker,
    onClose: function () {
      syncSettingsUi();
      quickDrawer.updateState({ profileLabel: activeProfileLabel() });
      pcToolbox.updateState({ profileLabel: activeProfileLabel() });
      if (quickDrawer.isOpen()) {
        focusElementWithRing(quickDrawerEl.querySelector("#qd-profile-btn"));
      } else if (currentView === "settings" && !isStreaming) {
        focusElementWithRing(openRemapperSettingsBtn);
      }
    },
    onCaptureStateChange: function (capturing) {
      remapperCaptureActive = capturing;
    },
  });

  function toggleStickMouseAction() {
    const ge = activeTransport && activeTransport.getGamepadEngine && activeTransport.getGamepadEngine();
    if (!ge) return;
    const next = ge.toggleStickMouseMode();
    stickMouseActive = next;
    stickMouseBadge.hidden = !next;
    radialMenu.updateState({ stickMouse: next });
    showToast("Stick-Mouse", next ? "Enabled (A=Left, B=Right, D-Pad=Scroll)" : "Disabled", false);
  }

  function toggleHudAction() {
    prefs.showHud = !prefs.showHud;
    savePrefs();
    if (isStreaming) {
      hudStats.hidden = !prefs.showHud;
    }
    quickDrawer.updateState({ showHud: prefs.showHud });
    pcToolbox.updateState({ showHud: prefs.showHud });
    radialMenu.updateState({ showHud: prefs.showHud });
    syncSettingsUi();
  }

  function toggleAudioMuteAction() {
    videoEl.muted = !videoEl.muted;
    quickDrawer.updateState({ audioMuted: Boolean(videoEl.muted) });
    showToast("Stream Audio", videoEl.muted ? "Muted" : "Unmuted", false);
  }

  function requestIdrAction() {
    if (activeTransport && activeTransport.requestKeyframe && activeTransport.requestKeyframe()) {
      showToast("Instant IDR", "Requested keyframe / latency resync.", false);
    } else {
      showToast("IDR unavailable", "Current backend does not support client IDR requests.", true);
    }
  }

  function openSoftKeyboard() {
    if (!isStreaming) return;
    softKbInput.value = "";
    softKbModal.hidden = false;
    focusElementWithRing(softKbInput);
  }

  function closeSoftKeyboard() {
    softKbModal.hidden = true;
  }

  const radialMenu = createRadialMenu({
    rootEl: radialMenuEl,
    onActivity: function () {
      remoteGuard.markGamepadActivity();
    },
    onAction: function (actionId) {
      // Hub Radial Menu actions (RT outside stream)
      if (actionId === "hub-settings") {
        previousView = currentView === "settings" ? "hosts" : currentView;
        setView("settings", false);
      } else if (actionId === "hub-profiles") {
        remapperModal.open();
      } else if (actionId === "hub-refresh") {
        refreshCurrentHubView();
      } else if (actionId === "hub-add-host") {
        openHostEditor(null);
      }
      // In-Stream Radial Menu actions
      else if (actionId === "quick-settings") {
        openQuickDrawer();
      } else if (actionId === "pc-toolbox") {
        openPcToolbox();
      } else if (actionId === "mouse") {
        toggleStickMouseAction();
      } else if (actionId === "disconnect") {
        stopStream(false);
      } else if (actionId === "quit") {
        stopStream(true);
      }
    },
  });

  const quickDrawer = createVoidLinkToolbox({
    rootEl: quickDrawerEl,
    onRequestIdr: function () {
      requestIdrAction();
    },
    onToggleHud: function () {
      toggleHudAction();
    },
    onToggleMute: function () {
      toggleAudioMuteAction();
    },
    onOpenRemapper: function () {
      remapperModal.open();
    },
    onApplyReconnect: function (newCfg) {
      prefs.bitrateKbps = Number(newCfg.bitrateKbps) || prefs.bitrateKbps;
      prefs.videoPacingMode = newCfg.videoPacingMode || prefs.videoPacingMode;
      savePrefs();
      syncSettingsUi();
      quickDrawer.close();
      if (activeStreamApp) {
        const target = Object.assign({}, activeStreamApp, { running: true });
        showToast(
          "Reconnecting",
          "Applying " + String(Math.round(prefs.bitrateKbps / 1000)) + " Mbps • " + prefs.videoPacingMode + "…",
          false
        );
        launchApp(target, { resume: true, forceLaunch: true });
      }
    },
  });

  const pcToolbox = createPcToolbox({
    rootEl: pcToolboxEl,
    onSwitchProfile: function () {
      remapperModal.open();
    },
    onOpenSoftKeyboard: function () {
      openSoftKeyboard();
    },
    onToggleHud: function () {
      toggleHudAction();
    },
    onQuitApp: function () {
      stopStream(true);
    },
    onSendShortcut: function (shortcut) {
      if (activeTransport && typeof activeTransport.sendKeyCombo === "function") {
        const ok = activeTransport.sendKeyCombo(shortcut.codes);
        showToast(
          ok ? "Shortcut Sent" : "Shortcut Failed",
          ok ? shortcut.title + " (" + shortcut.badge + ")" : "DataChannel not open.",
          !ok
        );
      } else {
        showToast("Shortcut Unavailable", "Keyboard shortcuts require Vibepollo Native WebRTC.", true);
      }
    },
  });

  function openHubRadialMenu() {
    if (isStreaming || isLaunching || isOverlayOpen()) return;
    radialMenu.open({
      mode: "hub",
      appTitle: activeHost ? activeHost.name : "VoidLink-Tizen",
    });
  }

  function openStreamRadialMenu() {
    if (!isStreaming) return;
    radialMenu.open({
      mode: "stream",
      stickMouse: stickMouseActive,
      showHud: prefs.showHud,
      appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
    });
  }

  function openQuickDrawer() {
    if (!isStreaming) return;
    const caps = activeConnectionInfo && activeConnectionInfo.capabilities;
    const maxBitrate =
      caps && Array.isArray(caps.bitratesKbps) && caps.bitratesKbps.length > 0
        ? caps.bitratesKbps[caps.bitratesKbps.length - 1]
        : 120000;
    quickDrawer.open(
      {
        bitrateKbps: prefs.bitrateKbps,
        videoPacingMode: prefs.videoPacingMode,
      },
      {
        showHud: prefs.showHud,
        audioMuted: Boolean(videoEl.muted),
        profileLabel: activeProfileLabel(),
        appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
        transportLabel:
          (activeConnectionInfo && activeConnectionInfo.protocolLabel) || "Vibepollo Native",
        maxBitrateKbps: maxBitrate,
      }
    );
  }

  function openPcToolbox() {
    if (!isStreaming) return;
    pcToolbox.open({
      showHud: prefs.showHud,
      profileLabel: activeProfileLabel(),
      appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
    });
  }

  function updateControlHints() {
    if (!controlHintsEl) return;
    if (currentView === "hosts") {
      controlHintsEl.innerHTML =
        '<span class="hint-chip"><kbd>A</kbd><span>Select</span></span>' +
        '<span class="hint-chip"><kbd>Y</kbd><span>Host Menu</span></span>' +
        '<span class="hint-chip"><kbd>RT</kbd><span>Radial Menu</span></span>';
    } else if (currentView === "apps") {
      controlHintsEl.innerHTML =
        '<span class="hint-chip"><kbd>A</kbd><span>Launch</span></span>' +
        '<span class="hint-chip"><kbd>B</kbd><span>Back</span></span>' +
        '<span class="hint-chip"><kbd>X</kbd><span>Quit App</span></span>' +
        '<span class="hint-chip"><kbd>RT</kbd><span>Radial Menu</span></span>';
    } else {
      controlHintsEl.innerHTML =
        '<span class="hint-chip"><kbd>A</kbd><span>Toggle</span></span>' +
        '<span class="hint-chip"><kbd>&#9664;&#9654;</kbd><span>Adjust</span></span>' +
        '<span class="hint-chip"><kbd>B</kbd><span>Back</span></span>';
    }
  }

  function handleBackAction() {
    if (picker.isOpen()) {
      picker.close(true);
      return;
    }
    if (!softKbModal.hidden) {
      closeSoftKeyboard();
      return;
    }
    if (remapperModal.isOpen()) {
      remapperModal.close();
      return;
    }
    if (pcToolbox.isOpen()) {
      pcToolbox.close();
      return;
    }
    if (quickDrawer.isOpen()) {
      quickDrawer.close();
      return;
    }
    if (radialMenu.isOpen()) {
      radialMenu.goBack();
      return;
    }
    if (!displayLockModal.hidden) {
      closeDisplayLockModal();
      return;
    }
    if (!conflictModal.hidden) {
      closeConflictModal();
      return;
    }
    if (!hostModal.hidden) {
      closeHostEditor();
      return;
    }
    if (!pairModal.hidden) {
      pairModal.hidden = true;
      return;
    }
    if (isLaunching) {
      cancelLaunch();
      return;
    }
    if (isStreaming) {
      openStreamRadialMenu();
      return;
    }
    if (currentView === "settings") {
      setView(previousView || "hosts", false);
      return;
    }
    if (currentView === "apps") {
      setView("hosts", false);
    }
  }

  function handleGamepadX(activeEl) {
    if (isStreaming || isLaunching || isOverlayOpen()) return;
    if (currentView !== "apps" || !activeEl) return;
    const card = activeEl.closest ? activeEl.closest(".app-card") : null;
    if (!card) return;
    const appId = card.getAttribute("data-app-id");
    const app = activeApps.find(function (a) { return String(a.id) === String(appId); });
    if (!app || !app.running) {
      showToast("Not Running", "Highlight an active running app and press X to quit it.", false);
      return;
    }
    quitRunningAppFromGrid(app);
  }

  function handleGamepadY(activeEl) {
    if (isStreaming || isLaunching || isOverlayOpen()) return;
    if (currentView !== "hosts" || !activeEl) return;
    const card = activeEl.closest ? activeEl.closest(".gateway-card") : null;
    if (!card) return;
    const hostId = card.getAttribute("data-host-id");
    const host = hostStore.list().find(function (h) { return h.id === hostId; });
    if (host) {
      openHostActionMenu(host, activeEl);
    }
  }

  const uiGamepadNav = createUiGamepadNavigator({
    isUiActive: function () {
      if (radialMenu.isOpen()) return false;
      if (isStreaming) {
        return (
          quickDrawer.isOpen() ||
          pcToolbox.isOpen() ||
          !softKbModal.hidden ||
          remapperModal.isOpen() ||
          picker.isOpen()
        );
      }
      return true;
    },
    isCaptureMode: function () {
      return remapperCaptureActive;
    },
    onBack: handleBackAction,
    onX: handleGamepadX,
    onY: handleGamepadY,
    onRT: openHubRadialMenu,
    onActivity: function () {
      remoteGuard.markGamepadActivity();
    },
  });
  uiGamepadNav.start();

  function setView(nextView, streaming) {
    currentView = nextView;
    isStreaming = Boolean(streaming);
    radialMenu.close();
    quickDrawer.close();
    pcToolbox.close();
    closeSoftKeyboard();

    homeScreen.hidden = isStreaming || isLaunching;
    streamingScreen.hidden = !isStreaming;
    videoEl.hidden = !isStreaming;
    gamepadOverlay.setEnabled(prefs.showGamepadOverlay);
    gamepadOverlay.setStreaming(isStreaming);

    gatewayScreen.hidden = nextView !== "hosts";
    applicationsScreen.hidden = nextView !== "apps";
    settingsScreen.hidden = nextView !== "settings";

    topBackButton.hidden = nextView === "hosts";
    topAddHostBtn.hidden = nextView !== "hosts";
    settingsButton.hidden = nextView === "settings";

    if (nextView === "hosts") {
      topTitle.textContent = "Hosts";
      renderHosts();
    } else if (nextView === "apps") {
      topBackLabel.textContent = "Hosts";
      topTitle.textContent =
        (activeConnectionInfo && activeConnectionInfo.hostName) ||
        (activeHost && activeHost.name) ||
        "Applications";
      renderApps();
    } else if (nextView === "settings") {
      topBackLabel.textContent = previousView === "apps" ? "Applications" : "Hosts";
      topTitle.textContent = "Settings";
      syncSettingsUi();
    }

    updateControlHints();

    if (isStreaming) {
      hudStats.hidden = !prefs.showHud;
      stickMouseBadge.hidden = !stickMouseActive;
    } else {
      hudStats.hidden = true;
      stickMouseBadge.hidden = true;
      stickMouseActive = false;
      playbackPrompt.hidden = true;
      focusInitialForView(nextView);
    }
  }

  function focusInitialForView(view) {
    if (view === "hosts") {
      const first = gatewayGrid.querySelector(".focusable") || emptyAddHostBtn || topAddHostBtn;
      if (first) focusElementWithRing(first);
    } else if (view === "apps") {
      const first = applicationsGrid.querySelector(".focusable") || topBackButton;
      if (first) focusElementWithRing(first);
    } else if (view === "settings") {
      const selCat = settingsScreen.querySelector(".settings-category.is-selected");
      if (selCat) focusElementWithRing(selCat);
    }
  }

  function openHostActionMenu(host, triggerEl) {
    activeHostMenuId = host.id;
    picker.open({
      title: host.name,
      triggerEl: triggerEl,
      value: "",
      options: [
        { value: "edit", label: "Host Settings", icon: "settings" },
        { value: "remove", label: "Remove Host", icon: "trash", danger: true },
      ],
      onSelect: function (val) {
        const target = hostStore.list().find(function (h) { return h.id === activeHostMenuId; });
        if (!target) return;
        if (val === "edit") {
          openHostEditor(target);
        } else if (val === "remove") {
          hostStore.remove(target.id);
          renderHosts();
          showToast("Host Removed", target.name, false);
        }
      },
    });
  }

  function renderHosts() {
    const hosts = hostStore.list();
    gatewayGrid.innerHTML = "";
    gatewayEmptyState.hidden = hosts.length > 0;

    hosts.forEach(function (host) {
      const card = document.createElement("div");
      card.className = "gateway-card";
      card.setAttribute("data-host-id", host.id);

      const isNative = host.backend === BACKENDS.VIBEPOLLO_NATIVE;
      const isAuthed = isNative ? Boolean(host.apiToken) : Boolean(host.clientId);
      const addrLabel = isNative
        ? host.baseUrl
        : "ws://" + host.host + ":" + String(host.port || 8000);
      const isActiveHost = Boolean(activeHost && activeHost.id === host.id && activeConnectionInfo);
      const runningApp = isActiveHost
        ? activeApps.find(function (a) { return a.running; })
        : null;

      const statusText = isAuthed ? "● Online" : isNative ? "Token Needed" : "Pair Required";
      const statusClass = isAuthed ? "host-status-pill is-online" : "host-status-pill is-warn";
      const quickLabel = runningApp ? "▶ Resume" : "▶ Desktop";

      card.innerHTML =
        '<div class="host-card-top">' +
        '<div class="host-squircle-badge' + (isAuthed ? " is-authed" : "") + '">' +
        (isAuthed ? MONITOR_ICON_SVG : LOCK_ICON_SVG) +
        "</div>" +
        '<div class="host-card-meta">' +
        '<span class="gateway-name"></span>' +
        '<span class="gateway-address"></span>' +
        "</div>" +
        '<button type="button" class="host-more-btn focusable" data-action="menu" aria-label="Host options">⋯</button>' +
        "</div>" +
        '<div class="host-card-status-row">' +
        '<span class="' + statusClass + '"></span>' +
        '<span class="host-proto-tag"></span>' +
        "</div>" +
        '<div class="host-card-actions">' +
        '<button type="button" class="oneui-btn-secondary focusable" data-action="apps">Applications</button>' +
        '<button type="button" class="oneui-btn-primary focusable" data-action="quick">' + quickLabel + "</button>" +
        "</div>";

      card.querySelector(".gateway-name").textContent = host.name;
      card.querySelector(".gateway-address").textContent = addrLabel;
      card.querySelector(".host-status-pill").textContent = statusText;
      card.querySelector(".host-proto-tag").textContent = isNative ? "Vibepollo :47990" : "WS :8000";

      card.addEventListener("click", function (ev) {
        const actionBtn = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null;
        const action = actionBtn ? actionBtn.getAttribute("data-action") : "apps";
        if (action === "menu") {
          openHostActionMenu(host, actionBtn);
        } else if (action === "quick") {
          quickLaunchHost(host);
        } else {
          connectToHost(host);
        }
      });

      gatewayGrid.appendChild(card);
    });
  }

  function updateHostModalVisibility() {
    const isNative = hostEditorBackend === BACKENDS.VIBEPOLLO_NATIVE;
    hostUrlGroup.hidden = !isNative;
    hostTokenGroup.hidden = !isNative;
    hostWsGroup.hidden = isNative;
    updatePickerTriggerLabel(
      hostBackendBtn,
      findOptionLabel(HOST_BACKEND_OPTIONS, hostEditorBackend, HOST_BACKEND_OPTIONS[0].label)
    );
  }

  function openHostEditor(existing) {
    editingHostId = existing ? existing.id : null;
    hostModalHeading.textContent = existing ? "Host Settings" : "Add Host";
    hostModalError.hidden = true;

    const hasDevProxy = typeof __VIBEPOLLO_DEV_PROXY__ !== "undefined" && __VIBEPOLLO_DEV_PROXY__;
    if (existing) {
      hostEditorBackend = existing.backend || BACKENDS.VIBEPOLLO_NATIVE;
      hostNameInput.value = existing.name || "";
      hostUrlInput.value = existing.baseUrl || "";
      hostTokenInput.value = existing.apiToken || "";
      hostWsIpInput.value = existing.host || "192.168.1.100";
      hostWsPortInput.value = String(existing.port || 8000);
    } else {
      hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
      hostNameInput.value = hasDevProxy ? "Vibepollo (Tailscale Proxy)" : "Vibepollo PC";
      hostUrlInput.value = hasDevProxy ? "/vibepollo-api" : "http://192.168.1.100:47991";
      hostTokenInput.value = "";
      hostWsIpInput.value = "192.168.1.100";
      hostWsPortInput.value = "8000";
    }
    updateHostModalVisibility();
    hostModal.hidden = false;
    focusElementWithRing(hostNameInput);
  }

  function closeHostEditor() {
    hostModal.hidden = true;
    editingHostId = null;
  }

  function saveHostFromModal() {
    const backend = hostEditorBackend;
    const name = hostNameInput.value.trim();
    let candidate;
    if (backend === BACKENDS.VIBEPOLLO_NATIVE) {
      const baseUrl = hostUrlInput.value.trim();
      if (!baseUrl) {
        hostModalError.textContent =
          "Enter a Vibepollo URL (e.g. /vibepollo-api, http://192.168.1.x:47991, or https://host:47990).";
        hostModalError.hidden = false;
        return;
      }
      candidate = {
        id: editingHostId || undefined,
        backend: BACKENDS.VIBEPOLLO_NATIVE,
        name: name,
        baseUrl: baseUrl,
        apiToken: hostTokenInput.value.trim(),
      };
    } else {
      const host = hostWsIpInput.value.trim();
      const port = Number(hostWsPortInput.value) || 8000;
      if (!host) {
        hostModalError.textContent = "Enter the Gateway IPv4 address.";
        hostModalError.hidden = false;
        return;
      }
      candidate = {
        id: editingHostId || undefined,
        backend: BACKENDS.WS_GATEWAY,
        name: name,
        host: host,
        port: port,
      };
    }

    const saved = hostStore.upsert(candidate);
    if (!saved) {
      hostModalError.textContent = "Invalid host settings.";
      hostModalError.hidden = false;
      return;
    }
    closeHostEditor();
    renderHosts();
    showToast("Host Saved", saved.name, false);
  }

  function openConflictModal(app, conflictErr) {
    pendingConflictApp = app;
    const activeName =
      conflictErr && conflictErr.activeAppName ? conflictErr.activeAppName : "another session";
    conflictSummary.textContent =
      'Cannot launch "' +
      app.title +
      '" because "' +
      activeName +
      '" is currently active on Vibepollo.';
    conflictServerError.textContent =
      (conflictErr && (conflictErr.serverError || conflictErr.message)) ||
      "RTSP session already active";
    conflictModal.hidden = false;
    focusElementWithRing(conflictForceBtn);
  }

  function closeConflictModal() {
    conflictModal.hidden = true;
    pendingConflictApp = null;
    focusInitialForView(currentView);
  }

  function openDisplayLockModal(app, err, permissionNote) {
    pendingDisplayLockApp = app;
    displayLockSummary.textContent =
      'Cannot start "' +
      ((app && app.title) || "Application") +
      '" because Windows virtual display capture is still locked by an earlier session.';
    displayLockError.textContent =
      (err && (err.serverError || err.message)) ||
      "The previous app's display is still being released; retry after its capture stops";
    if (permissionNote) {
      displayLockPermNote.textContent = permissionNote;
      displayLockPermNote.hidden = false;
    } else {
      displayLockPermNote.textContent = "";
      displayLockPermNote.hidden = true;
    }
    displayLockModal.hidden = false;
    focusElementWithRing(displayLockRestartBtn);
  }

  function closeDisplayLockModal() {
    displayLockModal.hidden = true;
    pendingDisplayLockApp = null;
    focusInitialForView(currentView);
  }

  async function forceRestartAndRetryApp() {
    const app = pendingDisplayLockApp;
    if (!app || !activeTransport) {
      closeDisplayLockModal();
      return;
    }
    displayLockModal.hidden = true;
    isLaunching = true;
    homeScreen.hidden = true;
    launchingScreen.hidden = false;
    launchingHeading.textContent = "Restarting Vibepollo";
    launchingApp.textContent = app.title;
    launchingStatus.textContent = "Closing orphaned app & restarting capture service…";

    try {
      if (typeof activeTransport.forceRestartService === "function") {
        await activeTransport.forceRestartService(function (statusText) {
          launchingStatus.textContent = statusText;
        });
      }
      await refreshAppsFromHost();
      pendingDisplayLockApp = null;
      await launchApp(app, { resume: false, forceLaunch: true });
    } catch (err) {
      isLaunching = false;
      launchingScreen.hidden = true;
      setView("apps", false);
      if (err && err.isPermissionDenied) {
        openDisplayLockModal(
          app,
          { message: "The previous app's display is still being released; retry after its capture stops" },
          err.message
        );
        return;
      }
      openDisplayLockModal(
        app,
        err,
        "If restart did not clear the capture lock, grant /api/restart + /api/apps/close to your API token or click Restart in :47990/troubleshooting."
      );
    }
  }

  async function forceQuitAndLaunchConflictApp() {
    const app = pendingConflictApp;
    closeConflictModal();
    if (!app || !activeTransport) return;

    isLaunching = true;
    homeScreen.hidden = true;
    launchingScreen.hidden = false;
    launchingHeading.textContent = "Closing active session";
    launchingApp.textContent = app.title;
    launchingStatus.textContent = "Stopping current host session via /api/apps/close…";

    try {
      if (typeof activeTransport.forceQuitActiveSession === "function") {
        await activeTransport.forceQuitActiveSession();
      } else {
        await activeTransport.stopHostApp();
      }
      await launchApp(app, { resume: false, forceLaunch: true });
    } catch (err) {
      isLaunching = false;
      launchingScreen.hidden = true;
      setView("apps", false);
      showToast("Force quit failed", String((err && err.message) || err), true);
    }
  }

  async function quitRunningAppFromGrid(app) {
    if (!activeTransport || !app) return;
    showToast("Quitting App", "Stopping " + app.title + "…", false);
    try {
      if (typeof activeTransport.forceQuitActiveSession === "function") {
        await activeTransport.forceQuitActiveSession();
      } else {
        await activeTransport.stopHostApp();
      }
      await refreshAppsFromHost();
      showToast("App Closed", app.title + " stopped.", false);
    } catch (err) {
      showToast("Quit Failed", String((err && err.message) || err), true);
    }
  }

  async function establishHostConnection(host) {
    if (activeTransport) {
      try {
        await activeTransport.disconnect();
      } catch (_err) {}
      activeTransport = null;
    }

    activeHost = host;
    const transport = createTransport(host, {
      coverCache: coverCache,
      profileStore: profileStore,
      onPinRequired: function (pin) {
        pairPinDisplay.textContent = String(pin || "0000");
        pairModal.hidden = false;
      },
      onPaired: function (credentials) {
        pairModal.hidden = true;
        hostStore.upsert(
          Object.assign({}, host, {
            clientId: credentials.clientId,
            clientSecret: credentials.clientSecret,
          })
        );
      },
      onDisconnect: function () {
        if (isStreaming) {
          showToast("Disconnected", "Host connection closed.", true);
          stopStream(false);
        }
      },
      log: function (msg) {
        console.log("[VoidLink-Tizen]", msg);
      },
    });
    activeTransport = transport;

    const info = await transport.connect();
    activeConnectionInfo = info;
    activeApps = Array.isArray(info.apps) ? info.apps : [];
    updateConnectionInfoUi("Connected");
    return info;
  }

  async function connectToHost(host) {
    setStatusMessage("Connecting to " + host.name + "…", false);
    try {
      await establishHostConnection(host);
      setStatusMessage("", false);
      if (appsHostStatus) {
        appsHostStatus.hidden = false;
      }
      setView("apps", false);
    } catch (err) {
      pairModal.hidden = true;
      setStatusMessage(String((err && err.message) || err), true);
      showToast("Connection Failed", String((err && err.message) || err), true);
    }
  }

  async function quickLaunchHost(host) {
    setStatusMessage("Preparing " + host.name + "…", false);
    try {
      await establishHostConnection(host);
      setStatusMessage("", false);
      const running = activeApps.find(function (a) { return a.running; });
      const desktop = activeApps.find(function (a) {
        return String(a.title || "").toLowerCase().indexOf("desktop") !== -1;
      });
      const target = running || desktop || activeApps[0];
      if (!target) {
        setView("apps", false);
        showToast("No Apps", "No applications returned by host.", true);
        return;
      }
      await launchApp(target, { resume: Boolean(running) });
    } catch (err) {
      pairModal.hidden = true;
      setStatusMessage(String((err && err.message) || err), true);
      showToast("Quick Launch Failed", String((err && err.message) || err), true);
    }
  }

  async function refreshAppsFromHost() {
    if (!activeTransport || typeof activeTransport.getApps !== "function") return;
    try {
      const live = await activeTransport.getApps();
      if (live && Array.isArray(live.apps)) {
        activeApps = live.apps;
        if (currentView === "apps") {
          renderApps();
        } else if (currentView === "hosts") {
          renderHosts();
        }
      }
    } catch (_err) {}
  }

  async function refreshCurrentHubView() {
    if (currentView === "apps" && activeHost) {
      showToast("Refreshing", "Reloading apps from " + activeHost.name + "…", false);
      await refreshAppsFromHost();
    } else if (activeHost) {
      showToast("Refreshing", "Updating host status…", false);
      await refreshAppsFromHost();
    } else {
      renderHosts();
      showToast("Refreshed", "Host list updated.", false);
    }
  }

  function renderApps() {
    applicationsGrid.innerHTML = "";
    activeApps.forEach(function (app) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "app-card focusable";
      btn.setAttribute("data-app-id", String(app.id));

      const fallback = getAppFallbackArtwork(app);
      const runningBadge = app.running
        ? '<span class="app-running-badge">● Running</span>'
        : "";
      const runningDim = app.running
        ? '<div class="app-card-running-dim"><div class="app-play-circle">&#9654;</div></div>'
        : "";
      const subTag = app.remoteSession
        ? '<span class="app-card-subtag">' + app.remoteSession + "</span>"
        : app.running
          ? '<span class="app-card-subtag">Resume</span>'
          : "";

      btn.innerHTML =
        '<div class="app-card-artwork">' +
        '<div class="app-card-fallback">' +
        fallback.svg +
        '<span class="app-card-fallback-tag"></span>' +
        "</div>" +
        runningBadge +
        runningDim +
        "</div>" +
        '<div class="app-card-footer">' +
        '<span class="app-card-title"></span>' +
        subTag +
        "</div>";

      btn.querySelector(".app-card-fallback-tag").textContent = fallback.tag;
      btn.querySelector(".app-card-title").textContent = app.title;

      btn.addEventListener("click", function () {
        launchApp(app);
      });
      applicationsGrid.appendChild(btn);

      if (app.artworkAvailable && activeTransport && activeTransport.fetchAppCover) {
        activeTransport.fetchAppCover(app).then(function (objectUrl) {
          if (!objectUrl || !btn.isConnected) return;
          const art = btn.querySelector(".app-card-artwork");
          const img = document.createElement("img");
          img.alt = "";
          img.onload = function () {
            const fb = art.querySelector(".app-card-fallback");
            if (fb) fb.hidden = true;
          };
          img.onerror = function () {
            if (img.parentNode) img.parentNode.removeChild(img);
          };
          img.src = objectUrl;
          art.insertBefore(img, art.firstChild);
        });
      }
    });
  }

  function updateConnectionInfoUi(webrtcState) {
    if (connHostName) connHostName.textContent = activeHost ? activeHost.name : "-";
    if (connHostAddr) {
      connHostAddr.textContent = activeHost
        ? activeHost.backend === BACKENDS.VIBEPOLLO_NATIVE
          ? activeHost.baseUrl
          : "ws://" + activeHost.host + ":" + String(activeHost.port || 8000)
        : "-";
    }
    if (connBackend) {
      connBackend.textContent =
        (activeConnectionInfo && activeConnectionInfo.protocolLabel) || "-";
    }
    if (connWebrtc && webrtcState) {
      connWebrtc.textContent = webrtcState;
    }
  }

  function syncSettingsUi() {
    // Segmented pills
    const segGroups = settingsScreen.querySelectorAll(".oneui-segment[data-segment]");
    for (let g = 0; g < segGroups.length; g += 1) {
      const group = segGroups[g];
      const key = group.getAttribute("data-segment");
      let currentVal = "";
      if (key === "resolution") currentVal = prefs.resolution;
      else if (key === "fps") currentVal = String(prefs.fps);
      else if (key === "codec") currentVal = prefs.codec;
      else if (key === "videoPacingMode") currentVal = prefs.videoPacingMode;
      else if (key === "showHud") currentVal = prefs.showHud ? "on" : "off";

      const btns = group.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        const active = btns[i].getAttribute("data-value") === currentVal;
        btns[i].classList.toggle("is-active", active);
        btns[i].setAttribute("aria-checked", active ? "true" : "false");
      }
    }

    // Sliders
    if (bitrateSlider) {
      const mbps = Math.min(120, Math.max(10, Math.round((prefs.bitrateKbps || 30000) / 1000)));
      bitrateSlider.value = String(mbps);
      updateSliderTrackFill(bitrateSlider);
      if (bitrateSliderVal) bitrateSliderVal.textContent = String(mbps) + " Mbps";
    }
    if (queueLimitSlider) {
      const ms = Math.min(100, Math.max(10, Number(prefs.queueLimitMs) || 30));
      queueLimitSlider.value = String(ms);
      updateSliderTrackFill(queueLimitSlider);
      if (queueLimitSliderVal) queueLimitSliderVal.textContent = String(ms) + " ms";
    }

    // Capsule switches
    if (hdrSwitch) hdrSwitch.setAttribute("aria-checked", prefs.hdr ? "true" : "false");
    if (gamepadOverlaySwitch) {
      gamepadOverlaySwitch.setAttribute("aria-checked", prefs.showGamepadOverlay ? "true" : "false");
    }
    if (hostAudioSwitch) {
      hostAudioSwitch.setAttribute("aria-checked", prefs.playAudioOnPc ? "true" : "false");
    }
    if (swapAbxySwitch) {
      const pad = firstConnectedGamepad();
      const prof = profileStore.getProfile(pad ? pad.id : "default");
      const isSwapped = Boolean(
        prof && (prof.preset === "nintendo" || (prof.buttonMap && prof.buttonMap.A === 1 && prof.buttonMap.B === 0))
      );
      swapAbxySwitch.setAttribute("aria-checked", isSwapped ? "true" : "false");
    }

    const padNow = firstConnectedGamepad();
    if (inputControllerName) {
      inputControllerName.textContent = padNow ? padNow.id : "Not connected";
    }

    updateConnectionInfoUi();
  }

  function updateHud(stats) {
    if (!stats || hudStats.hidden) return;
    hudPath.textContent = stats.transportPath || "-";
    hudCodec.textContent =
      (stats.codec || "-") +
      (stats.width && stats.height ? " " + stats.width + "×" + stats.height : "");
    hudBitrate.textContent =
      stats.bitrateMbps !== null ? stats.bitrateMbps.toFixed(1) + " Mbps" : "-";
    hudRtt.textContent =
      (stats.rttMs !== null ? stats.rttMs.toFixed(1) + " ms" : "-") +
      " / " +
      (stats.jitterMs !== null ? stats.jitterMs.toFixed(1) + " ms" : "-");
    hudFps.textContent =
      (stats.fps !== null ? Math.round(stats.fps) + " fps" : "-") +
      " (" +
      String(stats.framesDropped || 0) +
      " drop)";
    hudDecode.textContent =
      stats.decodeTimeMs !== null ? stats.decodeTimeMs.toFixed(2) + " ms" : "-";
    hudPlayout.textContent = stats.playoutDelayState || "-";
  }

  async function tryPlayVideo() {
    videoEl.muted = false;
    try {
      await videoEl.play();
      playbackPrompt.hidden = true;
    } catch (_err) {
      playbackPrompt.hidden = false;
    }
  }

  async function launchApp(app, launchOptions) {
    if (!activeTransport || !app) return;
    const opts = launchOptions || {};
    activeStreamApp = app;
    isLaunching = true;
    homeScreen.hidden = true;
    launchingScreen.hidden = false;
    launchingHeading.textContent =
      opts.resume || app.running ? "Resuming session" : "Starting session";
    launchingApp.textContent = app.title;
    launchingStatus.textContent = "Checking host session status…";

    const dims = parseResolution(prefs.resolution);
    const streamConfig = {
      width: dims.width,
      height: dims.height,
      fps: Number(prefs.fps) || 60,
      codec: prefs.codec || "hevc",
      hdr: Boolean(prefs.hdr),
      bitrateKbps: Number(prefs.bitrateKbps) || 30000,
      videoPacingMode: prefs.videoPacingMode || "latency",
      queueLimitMs: Number(prefs.queueLimitMs) || 30,
      playAudioOnPc: Boolean(prefs.playAudioOnPc),
      resume: opts.resume !== undefined ? Boolean(opts.resume) : Boolean(app.running),
      forceLaunch: Boolean(opts.forceLaunch),
    };

    let notifiedDisplayWait = false;
    try {
      await activeTransport.startSession(app, streamConfig, {
        onStatus: function (phase, text) {
          launchingStatus.textContent = text || "Connecting…";
          if (phase === "waiting-display" && !notifiedDisplayWait) {
            notifiedDisplayWait = true;
            showToast("Releasing Display", text || "Waiting for previous display to release…", false);
          }
        },
        onRemoteStream: function (stream) {
          videoEl.srcObject = stream;
          tryPlayVideo();
        },
        onConnectionState: function (state) {
          updateConnectionInfoUi(state);
          if (state === "connected") {
            isLaunching = false;
            launchingScreen.hidden = true;
            setView("apps", true);
          } else if (state === "failed") {
            showToast("WebRTC Failed", "Peer connection failed.", true);
            stopStream(false);
          }
        },
        onStats: updateHud,
        isInputSuspended: function () {
          return isOverlayOpen();
        },
        onToolboxChord: function () {
          if (!isStreaming) return;
          if (quickDrawer.isOpen()) {
            quickDrawer.close();
          } else if (pcToolbox.isOpen()) {
            pcToolbox.close();
          } else if (radialMenu.isOpen()) {
            radialMenu.close();
          } else {
            openStreamRadialMenu();
          }
        },
        onGamepadActivity: function () {
          remoteGuard.markGamepadActivity();
        },
        onControllerChange: function (names) {
          if (inputControllerName) {
            inputControllerName.textContent =
              names && names.length > 0 ? names.join(", ") : "Not connected";
          }
          quickDrawer.updateState({ profileLabel: activeProfileLabel() });
          pcToolbox.updateState({ profileLabel: activeProfileLabel() });
        },
        onStickMouseChange: function (enabled) {
          stickMouseActive = Boolean(enabled);
          stickMouseBadge.hidden = !stickMouseActive;
          radialMenu.updateState({ stickMouse: stickMouseActive });
        },
      });
    } catch (err) {
      isLaunching = false;
      launchingScreen.hidden = true;
      if (err && err.isDisplayLockError) {
        setView("apps", false);
        openDisplayLockModal(app, err, "");
        return;
      }
      if (err && err.isSessionConflict) {
        setView("apps", false);
        openConflictModal(app, err);
        return;
      }
      setView("apps", false);
      showToast("Launch Failed", String((err && err.message) || err), true);
    }
  }

  async function cancelLaunch() {
    isLaunching = false;
    launchingScreen.hidden = true;
    if (activeTransport) {
      try {
        await activeTransport.stopSession();
      } catch (_err) {}
    }
    setView("apps", false);
  }

  async function stopStream(quitHostApp) {
    isLaunching = false;
    isStreaming = false;
    launchingScreen.hidden = true;
    radialMenu.close();
    quickDrawer.close();
    pcToolbox.close();
    closeSoftKeyboard();
    remapperModal.close();
    picker.close(false);
    gamepadOverlay.setStreaming(false);

    try {
      videoEl.pause();
    } catch (_err) {}
    videoEl.srcObject = null;
    videoEl.muted = false;

    if (activeTransport) {
      try {
        if (quitHostApp) {
          await activeTransport.stopHostApp();
        } else {
          await activeTransport.stopSession();
        }
      } catch (err) {
        showToast("Teardown Notice", String((err && err.message) || err), false);
      }
    }
    activeStreamApp = null;
    updateConnectionInfoUi("Idle");
    await refreshAppsFromHost();
    setView("apps", false);
  }

  // Wire Floating Top Bar & Empty State
  topBackButton.addEventListener("click", handleBackAction);
  topAddHostBtn.addEventListener("click", function () {
    openHostEditor(null);
  });
  emptyAddHostBtn.addEventListener("click", function () {
    openHostEditor(null);
  });
  settingsButton.addEventListener("click", function () {
    previousView = currentView === "settings" ? "hosts" : currentView;
    setView("settings", false);
  });

  // Wire Host Editor Modal
  hostBackendBtn.addEventListener("click", function () {
    picker.open({
      title: "Host Transport Backend",
      triggerEl: hostBackendBtn,
      value: hostEditorBackend,
      options: HOST_BACKEND_OPTIONS,
      onSelect: function (val) {
        hostEditorBackend = val;
        updateHostModalVisibility();
      },
    });
  });
  hostModalCancel.addEventListener("click", closeHostEditor);
  hostModalSave.addEventListener("click", saveHostFromModal);

  // Wire Conflict, Display-Lock & Pair Modals
  conflictCancelBtn.addEventListener("click", closeConflictModal);
  conflictForceBtn.addEventListener("click", forceQuitAndLaunchConflictApp);
  displayLockCancelBtn.addEventListener("click", closeDisplayLockModal);
  displayLockRestartBtn.addEventListener("click", forceRestartAndRetryApp);
  pairModalCancel.addEventListener("click", function () {
    pairModal.hidden = true;
  });

  // Wire Soft Keyboard Modal
  softKbCancel.addEventListener("click", closeSoftKeyboard);
  softKbSend.addEventListener("click", function () {
    const val = softKbInput.value;
    if (val && activeTransport && typeof activeTransport.sendText === "function") {
      activeTransport.sendText(val);
      showToast("Soft Keyboard", "Sent text to host PC.", false);
    }
    closeSoftKeyboard();
  });
  softKbEnter.addEventListener("click", function () {
    const val = softKbInput.value;
    if (activeTransport && typeof activeTransport.sendText === "function") {
      activeTransport.sendText((val || "") + "\n");
      showToast("Soft Keyboard", "Sent text + Enter to host PC.", false);
    }
    closeSoftKeyboard();
  });

  // Wire 2-Column Settings Category Rail
  const categoryButtons = settingsScreen.querySelectorAll(".settings-category");
  const settingsPanels = settingsScreen.querySelectorAll(".settings-panel");
  for (let i = 0; i < categoryButtons.length; i += 1) {
    (function (btn) {
      btn.addEventListener("click", function () {
        activeSettingsCategory = btn.getAttribute("data-category") || "video";
        for (let j = 0; j < categoryButtons.length; j += 1) {
          categoryButtons[j].classList.toggle("is-selected", categoryButtons[j] === btn);
        }
        for (let k = 0; k < settingsPanels.length; k += 1) {
          settingsPanels[k].hidden =
            settingsPanels[k].getAttribute("data-settings-panel") !== activeSettingsCategory;
        }
      });
    })(categoryButtons[i]);
  }

  // Wire One UI Segmented Pill Selectors in Settings
  const allSegGroups = settingsScreen.querySelectorAll(".oneui-segment[data-segment]");
  for (let g = 0; g < allSegGroups.length; g += 1) {
    (function (group) {
      const key = group.getAttribute("data-segment");
      const btns = group.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        (function (btn) {
          btn.addEventListener("click", function () {
            const val = btn.getAttribute("data-value");
            if (key === "resolution") prefs.resolution = val;
            else if (key === "fps") prefs.fps = Number(val) || 60;
            else if (key === "codec") prefs.codec = val;
            else if (key === "videoPacingMode") prefs.videoPacingMode = val;
            else if (key === "showHud") prefs.showHud = val === "on";
            savePrefs();
            syncSettingsUi();
          });
        })(btns[i]);
      }
    })(allSegGroups[g]);
  }

  // Wire One UI Horizontal Step Sliders in Settings
  bitrateSlider.addEventListener("input", function () {
    const mbps = Number(bitrateSlider.value) || 30;
    prefs.bitrateKbps = mbps * 1000;
    if (bitrateSliderVal) bitrateSliderVal.textContent = String(mbps) + " Mbps";
    updateSliderTrackFill(bitrateSlider);
    savePrefs();
  });

  queueLimitSlider.addEventListener("input", function () {
    const ms = Number(queueLimitSlider.value) || 30;
    prefs.queueLimitMs = ms;
    if (queueLimitSliderVal) queueLimitSliderVal.textContent = String(ms) + " ms";
    updateSliderTrackFill(queueLimitSlider);
    savePrefs();
  });

  // Wire One UI Capsule Switches in Settings
  hdrSwitch.addEventListener("click", function () {
    prefs.hdr = !prefs.hdr;
    savePrefs();
    syncSettingsUi();
  });

  swapAbxySwitch.addEventListener("click", function () {
    const pad = firstConnectedGamepad();
    const id = pad ? pad.id : "default";
    const cur = profileStore.getProfile(id);
    const isCurrentlySwapped = Boolean(
      cur && (cur.preset === "nintendo" || (cur.buttonMap && cur.buttonMap.A === 1 && cur.buttonMap.B === 0))
    );
    const nextPreset = isCurrentlySwapped ? "standard" : "nintendo";
    const nextProf = Object.assign({}, cur, clonePreset(nextPreset));
    profileStore.setProfile(id, nextProf);
    syncSettingsUi();
    showToast(
      "Controller Layout",
      isCurrentlySwapped ? "Standard A/B X/Y restored" : "Swapped A↔B & X↔Y (Nintendo)",
      false
    );
  });

  gamepadOverlaySwitch.addEventListener("click", function () {
    prefs.showGamepadOverlay = !prefs.showGamepadOverlay;
    gamepadOverlay.setEnabled(prefs.showGamepadOverlay);
    savePrefs();
    syncSettingsUi();
  });

  hostAudioSwitch.addEventListener("click", function () {
    prefs.playAudioOnPc = !prefs.playAudioOnPc;
    savePrefs();
    syncSettingsUi();
  });

  openRemapperSettingsBtn.addEventListener("click", function () {
    remapperModal.open();
  });

  playbackPrompt.addEventListener("click", tryPlayVideo);

  // Global keyboard & Samsung TV Remote handler
  window.addEventListener("keydown", function (ev) {
    const active = document.activeElement;
    const isTyping =
      active &&
      ((active.tagName === "INPUT" && active.type !== "range" && active.type !== "button") ||
        active.tagName === "TEXTAREA");

    if (BACK_KEY_CODES.indexOf(ev.keyCode) !== -1 || ev.key === "Escape") {
      ev.preventDefault();
      handleBackAction();
      return;
    }

    if (isTyping) return;

    // Desktop keyboard shortcut for Hub Radial Menu (Tab or M)
    if (!isStreaming && !isLaunching && !isOverlayOpen() && (ev.key === "Tab" || ev.key === "m" || ev.key === "M")) {
      ev.preventDefault();
      openHubRadialMenu();
      return;
    }

    if (isStreaming && !isOverlayOpen()) {
      const ge = activeTransport && activeTransport.getGamepadEngine && activeTransport.getGamepadEngine();
      if (ge && ge.sendKey) {
        ge.sendKey(true, ev.key, ev.code, ev.repeat, {
          alt: ev.altKey,
          ctrl: ev.ctrlKey,
          shift: ev.shiftKey,
          meta: ev.metaKey,
        });
      }
    }
  });

  window.addEventListener("keyup", function (ev) {
    if (isStreaming && !isOverlayOpen()) {
      const ge = activeTransport && activeTransport.getGamepadEngine && activeTransport.getGamepadEngine();
      if (ge && ge.sendKey) {
        ge.sendKey(false, ev.key, ev.code, false, {
          alt: ev.altKey,
          ctrl: ev.ctrlKey,
          shift: ev.shiftKey,
          meta: ev.metaKey,
        });
      }
    }
  });

  // Auto-seed Vite dev proxy host for instant Mac testing if store is empty
  if (
    hostStore.list().length === 0 &&
    typeof __VIBEPOLLO_DEV_PROXY__ !== "undefined" &&
    __VIBEPOLLO_DEV_PROXY__
  ) {
    hostStore.upsert({
      backend: BACKENDS.VIBEPOLLO_NATIVE,
      name: "Vibepollo (Tailscale Proxy)",
      baseUrl: "/vibepollo-api",
      apiToken: "",
    });
  }

  syncSettingsUi();
  setView("hosts", false);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", createApp);
} else {
  createApp();
}
