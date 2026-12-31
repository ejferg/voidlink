/**
 * VoidLink Shared 10-Foot Client — Main Application Controller
 * One UI TV × VoidLink Hybrid UI (Samsung Tizen, LG webOS, Web)
 *
 * Primary Transport: Native Nonary/Vibepollo WebRTC (:47990 / LAN :47991 / Vite Proxy)
 * Secondary Transport: Moonlight WS 8000 (tsoas v1 / OpenstreamCo Direct v2)
 * Strictly Chrome 79/80+ compatible for Smart TV WebViews.
 */

import "./crypto/gateway-auth.js";
import {
  HIGH_BITRATE_NIC_HINT,
  HIGH_BITRATE_NIC_THRESHOLD_KBPS,
  RESOLUTION_PRESETS,
  findNearestBitrateIndex,
  getBitrateStepsKbps,
  guardTizenResolutionFps,
  intersectVideoCodecs,
  normalizeResolutionValue,
  parseResolution,
  resolveEffectiveStreamCodec,
} from "@voidlink/core";
import {
  BACKENDS,
  createCoverCache,
  createHostStore,
  createTransport,
  loadBootstrapHostFromUrl,
  scanLanForVibepolloBridge,
} from "./transport/index.js";
import {
  getSupportedWebRtcVideoCodecs,
  probeLocalVideoCapabilities,
} from "./webrtc/index.js";
import {
  clearGamepadFocusClass,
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
  createQrPairModal,
  createRadialMenu,
  createRemapperModal,
  createVoidLinkToolbox,
  ensureAppShellMounted,
  updatePickerTriggerLabel,
} from "./voidlink-ui/index.js";
import { hydrateDataIcons, renderIcon } from "./ui/icons.js";
import { createSettingsNavigator } from "./ui/settings-nav.js";
import { createDefaultPlatformAdapter } from "./platform/index.js";

const LEGACY_PREFS_KEYS = ["voidlink.tizen.prefs.v2", "voidlink.tizen.prefs.v1"];

function buildDefaultPrefs(defaultCodec) {
  return {
    resolution: "1920x1080",
    fps: 60,
    codec: defaultCodec || "h264",
    hdr: false,
    bitrateKbps: 30000,
    bitrateManual: false,
    videoPacingMode: "latency",
    queueLimitMs: 30,
    hudMode: "off", // "off" | "compact" | "detailed"
    radialMenuDelayMs: 500, // 300..1200ms
    stickDeadzonePct: 5, // 0..25%
    stickMouseSpeed: 15, // 5..40
    stickMouseCurve: "balanced", // "linear" | "balanced" | "precision"
    multiController: true,
    emulatedController: "xbox360", // "xbox360" | "dualshock4"
    streamVolume: 100, // 0..100%
    audioChannels: 2, // 2 | 6 | 8
    showGamepadOverlay: false,
    playAudioOnPc: false,
  };
}

const HOST_BACKEND_OPTIONS = [
  { value: BACKENDS.VIBEPOLLO_NATIVE, label: "Vibepollo Native WebRTC (:47990 / LAN :47991)" },
  { value: BACKENDS.WS_GATEWAY, label: "WS 8000 Gateway / Direct v2 (tsoas / OpenstreamCo)" },
];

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
    return { tag: "Remote Input", svg: renderIcon("mouse", 46) };
  }
  if (rs === "monitor" || titleLower.indexOf("remote monitor") !== -1) {
    return { tag: "Remote Monitor", svg: renderIcon("dual-monitor", 46) };
  }
  if (titleLower.indexOf("desktop") !== -1) {
    return { tag: "Windows Desktop", svg: renderIcon("monitor", 46) };
  }
  if (titleLower.indexOf("steam") !== -1) {
    return { tag: "Steam", svg: renderIcon("gamepad", 46) };
  }
  if (titleLower.indexOf("playnite") !== -1) {
    return { tag: "Playnite", svg: renderIcon("play", 46) };
  }
  return { tag: "Application", svg: renderIcon("window-grid", 46) };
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

export function mountVoidLinkApp(platformAdapter, mountOptions) {
  const adapter = createDefaultPlatformAdapter(platformAdapter || {});
  const mountOpts = mountOptions || {};

  adapter.applyEnvironmentClasses();
  ensureAppShellMounted(adapter, mountOpts.rootEl || null);

  const IS_TV_MODE = Boolean(adapter.isTvMode());
  const IS_TIZEN_TV = Boolean(adapter.isTizenWebView() || IS_TV_MODE);
  const PREFS_STORAGE_KEY = adapter.storageKeys.prefs;
  const DEFAULT_PREFS = buildDefaultPrefs(adapter.getDefaultCodec());

  adapter.registerHardwareKeys();
  hydrateDataIcons(document);

  const storage = adapter.getStorage();
  const hostStore = createHostStore(storage, {
    storageKey: adapter.storageKeys.hosts,
  });
  const coverCache = createCoverCache({
    dbName: adapter.storageKeys.coverCacheDb,
  });
  const profileStore = createGamepadProfileStore(storage, {
    storageKey: adapter.storageKeys.gamepadProfiles,
  });

  // Subscribe to TV pointer visibility toggles (e.g., LG Magic Remote cursorStateChange)
  // so pointer mode and D-pad focus rings never fight.
  if (typeof adapter.onCursorStateChange === "function") {
    adapter.onCursorStateChange(function (cursorVisible) {
      if (typeof document !== "undefined" && document.documentElement) {
        document.documentElement.classList.toggle("is-pointer-active", Boolean(cursorVisible));
      }
      if (cursorVisible) {
        clearGamepadFocusClass();
      }
    });
  }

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
  const watchdogBanner = document.getElementById("watchdog-banner");
  const watchdogBannerMsg = document.getElementById("watchdog-banner-msg");
  const watchdogRetryBtn = document.getElementById("watchdog-retry-btn");
  const applicationsGrid = document.getElementById("applications-grid");
  const appsHostStatus = document.getElementById("apps-host-status");
  const toastRegion = document.getElementById("toast-region");
  const playbackPrompt = document.getElementById("playback-prompt");

  const launchingHeading = document.getElementById("launching-heading");
  const launchingApp = document.getElementById("launching-app");
  const launchingStatus = document.getElementById("launching-status");

  const hudStats = document.getElementById("hud-stats");
  const hudCompact = document.getElementById("hud-compact");
  const hudDetailed = document.getElementById("hud-detailed");
  const hudCodec = document.getElementById("hud-codec");
  const hudBitrate = document.getElementById("hud-bitrate");
  const hudRtt = document.getElementById("hud-rtt");
  const hudFps = document.getElementById("hud-fps");
  const hudLoss = document.getElementById("hud-loss");
  const hudDecode = document.getElementById("hud-decode");
  const hudPacing = document.getElementById("hud-pacing");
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
  const fpsGuardHint = document.getElementById("fps-guard-hint");
  const codecCapabilityCaption = document.getElementById("codec-capability-caption");
  const bitrateSlider = document.getElementById("bitrate-slider");
  const bitrateSliderVal = document.getElementById("bitrate-slider-val");
  const bitrateNicHint = document.getElementById("bitrate-nic-hint");
  const hdrCapabilitySub = document.getElementById("hdr-capability-sub");
  const queueLimitSlider = document.getElementById("queue-limit-slider");
  const queueLimitSliderVal = document.getElementById("queue-limit-slider-val");
  const radialDelaySlider = document.getElementById("radial-delay-slider");
  const radialDelayVal = document.getElementById("radial-delay-val");
  const stickDeadzoneSlider = document.getElementById("stick-deadzone-slider");
  const stickDeadzoneVal = document.getElementById("stick-deadzone-val");
  const stickMouseSpeedSlider = document.getElementById("stick-mouse-speed-slider");
  const stickMouseSpeedVal = document.getElementById("stick-mouse-speed-val");
  const streamVolumeSlider = document.getElementById("stream-volume-slider");
  const streamVolumeVal = document.getElementById("stream-volume-val");
  const hdrSwitch = document.getElementById("hdr-switch");
  const multiControllerSwitch = document.getElementById("multi-controller-switch");
  const swapAbxySwitch = document.getElementById("swap-abxy-switch");
  const gamepadOverlaySwitch = document.getElementById("gamepad-overlay-switch");
  const hostAudioSwitch = document.getElementById("host-audio-switch");
  const openRemapperSettingsBtn = document.getElementById("open-remapper-settings-btn");
  const controllerProfilesRow = document.getElementById("controller-profiles-row");

  const connHostName = document.getElementById("connection-gateway-name");
  const connHostAddr = document.getElementById("connection-gateway-address");
  const connBackend = document.getElementById("connection-sunshine-state");
  const connWebrtc = document.getElementById("connection-webrtc-state");
  const inputControllerName = document.getElementById("input-controller-name");
  const inputControllerSub = document.getElementById("input-controller-sub");

  // Host Editor Modal
  const hostModal = document.getElementById("host-editor-dialog");
  const hostModalHeading = document.getElementById("host-editor-heading");
  const hostBackendSegment = document.getElementById("host-backend-segment");
  const hostNameInput = document.getElementById("host-name-input");
  const hostUrlGroup = document.getElementById("host-url-group");
  const hostUrlInput = document.getElementById("host-url-input");
  const hostScanLanBtn = document.getElementById("host-scan-lan-btn");
  const hostPairQrBtn = document.getElementById("host-pair-qr-btn");
  const hostScanStatus = document.getElementById("host-scan-status");
  const hostTokenGroup = document.getElementById("host-token-group");
  const hostTokenInput = document.getElementById("host-token-input");
  const hostClearTokenBtn = document.getElementById("host-clear-token-btn");
  const hostTokenSavedNote = document.getElementById("host-token-saved-note");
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

  // Pair Modals (WS Gateway + RFC 8628 LAN Bridge QR/PIN)
  const pairModal = document.getElementById("gateway-pair-dialog");
  const pairPinDisplay = document.getElementById("pair-pin-display");
  const pairModalCancel = document.getElementById("gateway-pair-cancel");
  const bridgePairModalEl = document.getElementById("bridge-pair-dialog");

  // Exit Confirmation Modal (Root Home Back / B)
  const exitAppModal = document.getElementById("exit-app-dialog");
  const exitAppCancelBtn = document.getElementById("exit-app-cancel-btn");
  const exitAppConfirmBtn = document.getElementById("exit-app-confirm-btn");

  // State
  let prefs = loadPrefs();
  let currentView = "hosts";
  let previousView = "hosts";
  let activeSettingsCategory = "video";
  let activeHost = null;
  let activeTransport = null;
  let activeConnectionInfo = null;
  let activeApps = [];
  let cachedAppCards = [];
  let activeStreamApp = null;
  let lastControllerReadout = "__init__";
  let lastSwapAbxyState = null;
  let pendingConflictApp = null;
  let pendingDisplayLockApp = null;
  let isStreaming = false;
  let isLaunching = false;
  let stickMouseActive = false;
  let remapperCaptureActive = false;
  let editingHostId = null;
  let editingHostExistingToken = "";
  let editingTokenCleared = false;
  let lanScanGeneration = 0;
  let lanScanRunning = false;
  let hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
  let manualTokenFallbackUrl = "";
  let activeHostMenuId = null;
  let lastInnerBackAt = 0;
  let exitModalReturnFocus = null;

  const picker = createPickerController(pickerPopoverEl);

  function loadPrefs() {
    try {
      let src = storage ? storage.getItem(PREFS_STORAGE_KEY) : null;
      if (!src && storage) {
        for (let i = 0; i < LEGACY_PREFS_KEYS.length; i += 1) {
          const legacyVal = storage.getItem(LEGACY_PREFS_KEYS[i]);
          if (legacyVal) {
            src = legacyVal;
            break;
          }
        }
      }
      if (src) {
        const parsed = JSON.parse(src);
        const merged = Object.assign({}, DEFAULT_PREFS, parsed);
        merged.resolution = normalizeResolutionValue(merged.resolution);
        if (!parsed.hudMode && parsed.showHud === true) {
          merged.hudMode = "detailed";
        }
        if (typeof parsed.bitrateManual !== "boolean") {
          const preset = RESOLUTION_PRESETS[merged.resolution];
          const savedBitrate = Number(parsed.bitrateKbps);
          merged.bitrateManual = Boolean(
            isFinite(savedBitrate) &&
              savedBitrate > 0 &&
              preset &&
              savedBitrate !== preset.recommendedBitrateKbps &&
              savedBitrate !== DEFAULT_PREFS.bitrateKbps
          );
        }
        return merged;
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
      qrPairModal.isOpen() ||
      !hostModal.hidden ||
      !displayLockModal.hidden ||
      !conflictModal.hidden ||
      !pairModal.hidden ||
      Boolean(exitAppModal && !exitAppModal.hidden)
    );
  }

  function normalizeTypedBridgeUrl(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "";
    if (trimmed.indexOf("/") === 0 || /^https?:\/\//i.test(trimmed)) {
      return trimmed.replace(/\/+$/, "");
    }
    // Allow typing a bare LAN IPv4 (e.g. "10.0.0.15" or "10.0.0.15:47991")
    if (/^\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?$/.test(trimmed)) {
      return trimmed.indexOf(":") !== -1
        ? "http://" + trimmed
        : "http://" + trimmed + ":47991";
    }
    return trimmed;
  }

  const qrPairModal = createQrPairModal({
    rootEl: bridgePairModalEl,
    platform: adapter,
    isTizen: IS_TIZEN_TV,
    onApproved: function (result) {
      const displayName =
        (hostNameInput && hostNameInput.value.trim()) ||
        (result && result.hostName) ||
        "Vibepollo PC";
      const baseUrl =
        (result && result.baseUrl) || normalizeTypedBridgeUrl(hostUrlInput ? hostUrlInput.value : "");
      const saved = hostStore.upsert({
        id: editingHostId || undefined,
        backend: BACKENDS.VIBEPOLLO_NATIVE,
        name: displayName,
        baseUrl: baseUrl,
        apiToken: result.token,
      });
      if (activeHost && activeHost.id === saved.id) {
        activeHost = saved;
      }
      closeHostEditor();
      renderHosts();
      showToast("Host Paired", saved.name + " paired and saved!", false);
      const firstCardBtn = gatewayGrid && gatewayGrid.querySelector("button");
      focusElementWithRing(firstCardBtn || topAddHostBtn || settingsButton);
    },
    onManualFallback: function (reason) {
      manualTokenFallbackUrl = normalizeTypedBridgeUrl(hostUrlInput ? hostUrlInput.value : "");
      if (reason && hostScanStatus) {
        hostScanStatus.textContent = reason;
        hostScanStatus.hidden = false;
      }
      if (reason) {
        showToast("Manual Token Entry", reason, false);
      }
      if (!hostModal.hidden && hostTokenInput) {
        focusElementWithRing(hostTokenInput);
      }
    },
    onCancel: function () {
      if (!hostModal.hidden) {
        focusElementWithRing(hostPairQrBtn || hostTokenInput || hostModalCancel);
      }
    },
  });

  function openExitModal() {
    if (!exitAppModal || !exitAppModal.hidden) return;
    exitModalReturnFocus = document.activeElement;
    exitAppModal.hidden = false;
    focusElementWithRing(exitAppCancelBtn);
  }

  function closeExitModal() {
    if (!exitAppModal || exitAppModal.hidden) return;
    exitAppModal.hidden = true;
    const restore = exitModalReturnFocus;
    exitModalReturnFocus = null;
    if (restore && typeof restore.focus === "function" && document.body.contains(restore)) {
      focusElementWithRing(restore);
    } else {
      const firstHostBtn = gatewayGrid && gatewayGrid.querySelector("button");
      focusElementWithRing(firstHostBtn || topAddHostBtn || settingsButton);
    }
  }

  function confirmExitApp() {
    try {
      if (adapter.exitApp()) {
        return;
      }
    } catch (_err) {}

    closeExitModal();
    try {
      if (typeof window !== "undefined" && typeof window.close === "function") {
        window.close();
      }
    } catch (_err) {}
    showToast("Exit VoidLink", "Close this browser tab to exit on desktop.", false);
  }

  const remoteGuard = createRemoteCollisionGuard({
    isStreaming: function () {
      return isStreaming && !isOverlayOpen();
    },
    isBackKeyEvent: function (ev) {
      return adapter.isBackKeyEvent(ev);
    },
    registerHardwareKeys: function () {
      // Hardware keys are already registered by adapter.registerHardwareKeys() at boot.
    },
  });
  remoteGuard.install();

  const remapperModal = createRemapperModal({
    rootEl: remapperModalEl,
    profileStore: profileStore,
    picker: picker,
    onClose: function () {
      const pad = firstConnectedGamepad();
      const prof = profileStore.getProfile(pad ? pad.id : "default");
      if (prof && typeof prof.innerDeadzone === "number" && isFinite(prof.innerDeadzone)) {
        prefs.stickDeadzonePct = Math.min(25, Math.max(0, Math.round(prof.innerDeadzone * 100)));
        savePrefs();
      }
      syncSettingsUi();
      quickDrawer.updateState({ profileLabel: activeProfileLabel() });
      pcToolbox.updateState({ profileLabel: activeProfileLabel() });
      if (quickDrawer.isOpen()) {
        focusElementWithRing(quickDrawerEl.querySelector("#qd-profile-btn"));
      } else if (currentView === "settings" && !isStreaming) {
        if (controllerProfilesRow) {
          settingsNav.focusRowControl(controllerProfilesRow, openRemapperSettingsBtn);
        } else {
          focusElementWithRing(openRemapperSettingsBtn);
        }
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

  function applyStreamVolume() {
    const vol = Math.min(100, Math.max(0, Number(prefs.streamVolume) || 0));
    try {
      videoEl.volume = vol / 100;
    } catch (_err) {}
  }

  function applyHudVisibility() {
    const mode = prefs.hudMode || "off";
    const active = isStreaming && mode !== "off";
    hudStats.hidden = !active;
    if (hudCompact) hudCompact.hidden = !(active && mode === "compact");
    if (hudDetailed) hudDetailed.hidden = !(active && mode === "detailed");
  }

  function toggleHudAction() {
    if (prefs.hudMode === "off") prefs.hudMode = "compact";
    else if (prefs.hudMode === "compact") prefs.hudMode = "detailed";
    else prefs.hudMode = "off";
    savePrefs();
    applyHudVisibility();
    const isOn = prefs.hudMode !== "off";
    quickDrawer.updateState({ showHud: isOn });
    pcToolbox.updateState({ showHud: isOn });
    radialMenu.updateState({ showHud: isOn });
    syncSettingsUi();
    showToast(
      "Telemetry HUD",
      prefs.hudMode === "compact" ? "Compact" : prefs.hudMode === "detailed" ? "Detailed" : "Off",
      false
    );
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
      appTitle: activeHost ? activeHost.name : adapter.appName,
    });
  }

  function openStreamRadialMenu() {
    if (!isStreaming) return;
    radialMenu.open({
      mode: "stream",
      stickMouse: stickMouseActive,
      showHud: prefs.hudMode !== "off",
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
        showHud: prefs.hudMode !== "off",
        audioMuted: Boolean(videoEl.muted),
        profileLabel: activeProfileLabel(),
        appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
        transportLabel:
          (activeConnectionInfo && activeConnectionInfo.protocolLabel) || "Vibepollo Native",
        maxBitrateKbps: maxBitrate,
        bitratesKbps: caps && Array.isArray(caps.bitratesKbps) ? caps.bitratesKbps : null,
      }
    );
  }

  function openPcToolbox() {
    if (!isStreaming) return;
    pcToolbox.open({
      showHud: prefs.hudMode !== "off",
      profileLabel: activeProfileLabel(),
      appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
    });
  }

  function updateControlHints(focusedSettingsRow) {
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
      const kind = focusedSettingsRow ? focusedSettingsRow.getAttribute("data-row-kind") : "";
      const roAction = focusedSettingsRow ? focusedSettingsRow.getAttribute("data-readonly-action") : "";
      if (kind === "segment") {
        controlHintsEl.innerHTML =
          '<span class="hint-chip"><kbd>L / R</kbd><span>Choose</span></span>' +
          '<span class="hint-chip"><kbd>A</kbd><span>Select</span></span>' +
          '<span class="hint-chip"><kbd>B</kbd><span>Back</span></span>';
      } else if (kind === "slider") {
        controlHintsEl.innerHTML =
          '<span class="hint-chip"><kbd>L / R</kbd><span>Adjust</span></span>' +
          '<span class="hint-chip"><kbd>B</kbd><span>Back</span></span>';
      } else if (kind === "switch" || kind === "action") {
        controlHintsEl.innerHTML =
          '<span class="hint-chip"><kbd>A</kbd><span>' + (kind === "action" ? "Open" : "Toggle") + "</span></span>" +
          '<span class="hint-chip"><kbd>Left</kbd><span>Categories</span></span>' +
          '<span class="hint-chip"><kbd>B</kbd><span>Back</span></span>';
      } else if (kind === "readonly") {
        controlHintsEl.innerHTML =
          (roAction === "refresh-controller"
            ? '<span class="hint-chip"><kbd>A</kbd><span>Refresh</span></span>'
            : "") +
          '<span class="hint-chip"><kbd>Up / Down</kbd><span>Navigate</span></span>' +
          '<span class="hint-chip"><kbd>Left</kbd><span>Categories</span></span>' +
          '<span class="hint-chip"><kbd>B</kbd><span>Back</span></span>';
      } else {
        controlHintsEl.innerHTML =
          '<span class="hint-chip"><kbd>Up / Down</kbd><span>Category</span></span>' +
          '<span class="hint-chip"><kbd>Right / A</kbd><span>Open</span></span>' +
          '<span class="hint-chip"><kbd>B</kbd><span>Exit</span></span>';
      }
    }
  }

  function handleBackAction() {
    if (exitAppModal && !exitAppModal.hidden) {
      lastInnerBackAt = Date.now();
      closeExitModal();
      return;
    }
    if (picker.isOpen()) {
      lastInnerBackAt = Date.now();
      picker.close(true);
      return;
    }
    if (!softKbModal.hidden) {
      lastInnerBackAt = Date.now();
      closeSoftKeyboard();
      return;
    }
    if (remapperModal.isOpen()) {
      lastInnerBackAt = Date.now();
      remapperModal.close();
      return;
    }
    if (pcToolbox.isOpen()) {
      lastInnerBackAt = Date.now();
      pcToolbox.close();
      return;
    }
    if (quickDrawer.isOpen()) {
      lastInnerBackAt = Date.now();
      quickDrawer.close();
      return;
    }
    if (radialMenu.isOpen()) {
      lastInnerBackAt = Date.now();
      radialMenu.goBack();
      return;
    }
    if (!displayLockModal.hidden) {
      lastInnerBackAt = Date.now();
      closeDisplayLockModal();
      return;
    }
    if (!conflictModal.hidden) {
      lastInnerBackAt = Date.now();
      closeConflictModal();
      return;
    }
    if (qrPairModal.isOpen()) {
      lastInnerBackAt = Date.now();
      qrPairModal.close(true);
      return;
    }
    if (!hostModal.hidden) {
      lastInnerBackAt = Date.now();
      closeHostEditor();
      return;
    }
    if (!pairModal.hidden) {
      lastInnerBackAt = Date.now();
      pairModal.hidden = true;
      return;
    }
    if (isLaunching) {
      lastInnerBackAt = Date.now();
      cancelLaunch();
      return;
    }
    if (isStreaming) {
      lastInnerBackAt = Date.now();
      openStreamRadialMenu();
      return;
    }
    if (currentView === "settings") {
      lastInnerBackAt = Date.now();
      if (settingsNav.handleBack()) {
        return;
      }
      setView(previousView || "hosts", false);
      return;
    }
    if (currentView === "apps") {
      lastInnerBackAt = Date.now();
      setView("hosts", false);
      return;
    }
    if (currentView === "hosts") {
      // Guard against bounced/held Back or Gamepad B right after closing an inner view/modal.
      if (Date.now() - lastInnerBackAt < 260) {
        return;
      }
      openExitModal();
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

  const supportedCodecs = getSupportedWebRtcVideoCodecs();
  let probedLocalCapabilities = null;
  let pendingWatchdogRetry = null;

  function getMergedLocalCodecs() {
    return {
      h264: { supported: Boolean(supportedCodecs.h264), hdr: false },
      hevc: {
        supported: Boolean(
          supportedCodecs.hevc ||
            (probedLocalCapabilities && probedLocalCapabilities.hevc && probedLocalCapabilities.hevc.supported)
        ),
        hdr: Boolean(
          probedLocalCapabilities && probedLocalCapabilities.hevc && probedLocalCapabilities.hevc.hdr
        ),
      },
      av1: {
        supported: Boolean(
          supportedCodecs.av1 ||
            (probedLocalCapabilities && probedLocalCapabilities.av1 && probedLocalCapabilities.av1.supported)
        ),
        hdr: Boolean(
          probedLocalCapabilities && probedLocalCapabilities.av1 && probedLocalCapabilities.av1.hdr
        ),
      },
    };
  }

  function isLocalHdrConfirmed() {
    return Boolean(
      probedLocalCapabilities &&
        ((probedLocalCapabilities.hevc && probedLocalCapabilities.hevc.hdr) ||
          (probedLocalCapabilities.av1 && probedLocalCapabilities.av1.hdr))
    );
  }

  function getActiveHostCapabilities() {
    if (activeTransport && typeof activeTransport.getCapabilities === "function") {
      const cached = activeTransport.getCapabilities();
      if (cached) return cached;
    }
    return (activeConnectionInfo && activeConnectionInfo.capabilities) || null;
  }

  function getActiveBitrateSteps() {
    return getBitrateStepsKbps(getActiveHostCapabilities());
  }

  function getMaxHostFpsForResolution(hostCaps, width, height) {
    if (hostCaps && Array.isArray(hostCaps.videoModes) && hostCaps.videoModes.length > 0) {
      const mode = hostCaps.videoModes.find(function (m) {
        return Number(m.width) === Number(width) && Number(m.height) === Number(height);
      });
      if (mode && Array.isArray(mode.frameRates) && mode.frameRates.length > 0) {
        let highest = 0;
        for (let i = 0; i < mode.frameRates.length; i += 1) {
          if (mode.frameRates[i] > highest) highest = mode.frameRates[i];
        }
        if (highest > 0) return highest;
      }
    }
    if (hostCaps && hostCaps.limits && typeof hostCaps.limits.maxFps === "number") {
      return hostCaps.limits.maxFps;
    }
    if (hostCaps && typeof hostCaps.maxFps === "number") {
      return hostCaps.maxFps;
    }
    return 120;
  }

  function hideWatchdogBanner() {
    pendingWatchdogRetry = null;
    if (watchdogBanner) {
      watchdogBanner.hidden = true;
    }
  }

  function showWatchdogBanner(host, mode, message) {
    pendingWatchdogRetry = { host: host, mode: mode || "connect" };
    if (watchdogBannerMsg) {
      watchdogBannerMsg.textContent =
        message ||
        "Gaming PC is awake (VoidLink Bridge online), waiting for Vibepollo (:47990) service…";
    }
    if (watchdogBanner) {
      watchdogBanner.hidden = false;
    }
    setStatusMessage("", false);
    if (watchdogRetryBtn) {
      focusElementWithRing(watchdogRetryBtn);
    }
  }

  function applyDynamicCapabilitiesToSettings() {
    const hostCaps = getActiveHostCapabilities();
    const mergedLocal = getMergedLocalCodecs();
    const localHdr = isLocalHdrConfirmed();

    // 1. Codec intersection + auto-heal saved prefs
    const codecRes = resolveEffectiveStreamCodec(
      prefs.codec,
      prefs.hdr,
      hostCaps,
      mergedLocal,
      {
        isTizenWebView: IS_TIZEN_TV,
        localHdrConfirmed: localHdr,
      }
    );
    let prefsChanged = false;
    if (prefs.codec !== codecRes.codec) {
      prefs.codec = codecRes.codec;
      prefsChanged = true;
    }
    if (prefs.hdr && !codecRes.hdr) {
      prefs.hdr = false;
      prefsChanged = true;
    }

    const intersection = codecRes.intersection;
    const codecGroup = settingsScreen.querySelector('.oneui-segment[data-segment="codec"]');
    const disabledCaptions = [];
    if (codecGroup) {
      const btns = codecGroup.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        const btn = btns[i];
        const val = btn.getAttribute("data-value");
        const entry = intersection.byCodec[val];
        const supported = entry ? entry.supported : true;
        btn.disabled = !supported;
        btn.setAttribute("aria-disabled", supported ? "false" : "true");
        btn.classList.toggle("is-unsupported", !supported);
        const baseLabel = val === "h264" ? "H.264" : val === "hevc" ? "HEVC" : "AV1";
        btn.innerHTML = supported
          ? baseLabel
          : baseLabel + '<span class="seg-na-badge">N/A</span>';
        if (!supported && entry && entry.caption) {
          disabledCaptions.push(baseLabel + ": " + entry.caption);
        }
      }
    }
    if (codecCapabilityCaption) {
      if (disabledCaptions.length > 0) {
        codecCapabilityCaption.textContent = disabledCaptions.join(" · ");
        codecCapabilityCaption.hidden = false;
      } else {
        codecCapabilityCaption.textContent = "";
        codecCapabilityCaption.hidden = true;
      }
    }

    // 2. Experimental 120 FPS availability & Tizen <=1080p hardware decoder guard
    const dims = parseResolution(prefs.resolution);
    const maxHostFps = getMaxHostFpsForResolution(hostCaps, dims.width, dims.height);
    const fpsGuard = guardTizenResolutionFps(dims.width, dims.height, prefs.fps, {
      isTizen: IS_TIZEN_TV,
      maxHostFps: maxHostFps,
    });
    if (fpsGuard.capped && prefs.fps !== fpsGuard.fps) {
      prefs.fps = fpsGuard.fps;
      prefsChanged = true;
    }

    const fpsGroup = settingsScreen.querySelector('.oneui-segment[data-segment="fps"]');
    if (fpsGroup) {
      const fpsBtns = fpsGroup.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < fpsBtns.length; i += 1) {
        const btn = fpsBtns[i];
        const valNum = Number(btn.getAttribute("data-value")) || 60;
        const allowed = valNum === 120 ? fpsGuard.allow120Fps : valNum <= fpsGuard.maxAllowedFps;
        btn.disabled = !allowed;
        btn.setAttribute("aria-disabled", allowed ? "false" : "true");
        btn.classList.toggle("is-unsupported", !allowed);
        btn.innerHTML = allowed
          ? String(valNum)
          : String(valNum) + '<span class="seg-na-badge">N/A</span>';
      }
    }
    if (fpsGuardHint) {
      if (fpsGuard.reason) {
        fpsGuardHint.textContent = fpsGuard.reason;
        fpsGuardHint.hidden = false;
      } else {
        fpsGuardHint.textContent = "";
        fpsGuardHint.hidden = true;
      }
    }

    // 3. Bitrate ceiling clamping against host capabilities.bitratesKbps
    const steps = getBitrateStepsKbps(hostCaps);
    const maxStepKbps = steps[steps.length - 1] || 120000;
    if (prefs.bitrateKbps > maxStepKbps) {
      prefs.bitrateKbps = maxStepKbps;
      prefsChanged = true;
    }

    // 4. HDR availability readout for active codec
    const activeCodecEntry = intersection.byCodec[prefs.codec];
    const hdrAllowed = Boolean(activeCodecEntry && activeCodecEntry.hdrSupported);
    if (hdrSwitch) {
      hdrSwitch.disabled = !hdrAllowed;
      hdrSwitch.setAttribute("aria-disabled", hdrAllowed ? "false" : "true");
    }
    if (hdrCapabilitySub) {
      hdrCapabilitySub.textContent = hdrAllowed
        ? "10-bit PQ HDR output supported by host & TV"
        : IS_TIZEN_TV
          ? adapter.isTizenWebView()
            ? "10-bit PQ HDR disabled (requires host & Tizen WebView 10-bit confirmation)"
            : "10-bit PQ HDR disabled (requires host & TV WebView 10-bit confirmation)"
          : "10-bit PQ HDR unavailable for " + String(prefs.codec || "h264").toUpperCase();
    }

    if (prefsChanged) {
      savePrefs();
    }
  }

  // Probe local WebRTC 10-bit/HDR capabilities asynchronously without blocking boot.
  probeLocalVideoCapabilities()
    .then(function (probed) {
      probedLocalCapabilities = probed;
      applyDynamicCapabilitiesToSettings();
      if (currentView === "settings") {
        syncSettingsUi();
      }
    })
    .catch(function () {});

  function computeAppsGridColumns() {
    const w = typeof window !== "undefined" ? window.innerWidth : 1920;
    if (w <= 900) return 3;
    if (w <= 1180) return 4;
    return 5;
  }

  function handleAppsGridDirection(direction) {
    if (currentView !== "apps" || isStreaming || isLaunching || isOverlayOpen()) {
      return false;
    }
    const active = document.activeElement;
    if (active === topBackButton || active === settingsButton) {
      if (direction === "left" && active === settingsButton && !topBackButton.hidden) {
        return focusElementWithRing(topBackButton);
      }
      if (direction === "right" && active === topBackButton && !settingsButton.hidden) {
        return focusElementWithRing(settingsButton);
      }
      if (direction === "down" && cachedAppCards.length > 0) {
        return focusElementWithRing(cachedAppCards[0]);
      }
      return true;
    }

    const idx = cachedAppCards.indexOf(active);
    if (idx < 0) {
      if (cachedAppCards.length > 0) {
        return focusElementWithRing(cachedAppCards[0]);
      }
      return false;
    }
    const cols = computeAppsGridColumns();
    if (direction === "left") {
      if (idx > 0 && idx % cols !== 0) {
        return focusElementWithRing(cachedAppCards[idx - 1]);
      }
      return true;
    }
    if (direction === "right") {
      if (idx + 1 < cachedAppCards.length && (idx + 1) % cols !== 0) {
        return focusElementWithRing(cachedAppCards[idx + 1]);
      }
      return true;
    }
    if (direction === "up") {
      if (idx - cols >= 0) {
        return focusElementWithRing(cachedAppCards[idx - cols]);
      }
      const topTarget = idx >= Math.floor(cols / 2) && !settingsButton.hidden ? settingsButton : topBackButton;
      if (topTarget && !topTarget.hidden) {
        return focusElementWithRing(topTarget);
      }
      return true;
    }
    if (direction === "down") {
      const next = Math.min(cachedAppCards.length - 1, idx + cols);
      if (next !== idx) {
        return focusElementWithRing(cachedAppCards[next]);
      }
      return true;
    }
    return false;
  }

  function refreshConnectedControllerReadout(padOverride) {
    const pad = padOverride !== undefined ? padOverride : firstConnectedGamepad();
    const label = pad && pad.id ? pad.id : "Not connected";
    if (label !== lastControllerReadout) {
      lastControllerReadout = label;
      if (inputControllerName) {
        inputControllerName.textContent = label;
      }
      if (inputControllerSub) {
        inputControllerSub.textContent =
          pad && pad.id
            ? "Active Gamepad API device"
            : "Press any button on your controller to wake Gamepad API";
      }
      quickDrawer.updateState({ profileLabel: activeProfileLabel() });
      pcToolbox.updateState({ profileLabel: activeProfileLabel() });
    }
    if (swapAbxySwitch) {
      const prof = profileStore.getProfile(pad ? pad.id : "default");
      const isSwapped = Boolean(
        prof &&
          (prof.preset === "nintendo" ||
            (prof.buttonMap && prof.buttonMap.A === 1 && prof.buttonMap.B === 0))
      );
      if (isSwapped !== lastSwapAbxyState) {
        lastSwapAbxyState = isSwapped;
        swapAbxySwitch.setAttribute("aria-checked", isSwapped ? "true" : "false");
      }
    }
  }

  const settingsNav = createSettingsNavigator({
    settingsScreen: settingsScreen,
    topBackButton: topBackButton,
    isSettingsActive: function () {
      return currentView === "settings" && !isStreaming && !isLaunching && !isOverlayOpen();
    },
    onCategoryChanged: function (tabId) {
      activeSettingsCategory = tabId;
      if (tabId === "input") {
        refreshConnectedControllerReadout();
      }
    },
    onRowFocusChange: function (rowEl) {
      if (currentView === "settings") {
        updateControlHints(rowEl);
      }
    },
    onRefreshController: function () {
      const pad = firstConnectedGamepad();
      refreshConnectedControllerReadout(pad);
      showToast(
        "Controller Status",
        pad ? pad.id : "No controller detected — press any button on your gamepad.",
        false
      );
    },
  });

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
    onDirection: function (dir) {
      if (settingsNav.handleDirection(dir)) return true;
      return handleAppsGridDirection(dir);
    },
    onConfirm: function (activeEl) {
      return settingsNav.handleConfirm(activeEl);
    },
    onBack: handleBackAction,
    onX: handleGamepadX,
    onY: handleGamepadY,
    onRT: openHubRadialMenu,
    onGamepadChange: function (pad) {
      refreshConnectedControllerReadout(pad);
    },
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
    qrPairModal.close(false);
    if (exitAppModal) {
      exitAppModal.hidden = true;
    }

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
      applyHudVisibility();
      stickMouseBadge.hidden = !stickMouseActive;
    } else {
      applyHudVisibility();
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
      settingsNav.selectCategory(activeSettingsCategory || "video", "tab");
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
        { value: "remove", label: "Remove Host", icon: "trash-2", danger: true },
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

      const statusText = isAuthed ? "Online" : isNative ? "Token Needed" : "Pair Required";
      const statusClass = isAuthed ? "host-status-pill is-online" : "host-status-pill is-warn";
      const quickLabel = runningApp ? "Resume" : "Desktop";

      card.innerHTML =
        '<div class="host-card-top">' +
        '<div class="host-squircle-badge' + (isAuthed ? " is-authed" : "") + '">' +
        (isAuthed ? renderIcon("monitor", 28) : renderIcon("lock", 28)) +
        "</div>" +
        '<div class="host-card-meta">' +
        '<span class="gateway-name"></span>' +
        '<span class="gateway-address"></span>' +
        "</div>" +
        '<button type="button" class="host-more-btn focusable" data-action="menu" aria-label="Host options">' +
        renderIcon("more-horizontal", 20) +
        "</button>" +
        "</div>" +
        '<div class="host-card-status-row">' +
        '<span class="' + statusClass + '">' +
        (isAuthed ? '<span class="status-dot" aria-hidden="true"></span>' : "") +
        '<span class="host-status-text"></span>' +
        "</span>" +
        '<span class="host-proto-tag"></span>' +
        "</div>" +
        '<div class="host-card-actions">' +
        '<button type="button" class="oneui-btn-secondary focusable" data-action="apps">Applications</button>' +
        '<button type="button" class="oneui-btn-primary focusable" data-action="quick">' +
        '<span class="ui-icon" aria-hidden="true">' + renderIcon("play", 15) + "</span>" +
        "<span>" + quickLabel + "</span>" +
        "</button>" +
        "</div>";

      card.querySelector(".gateway-name").textContent = host.name;
      card.querySelector(".gateway-address").textContent = addrLabel;
      card.querySelector(".host-status-text").textContent = statusText;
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
    if (hostBackendSegment) {
      const segBtns = hostBackendSegment.querySelectorAll("[data-host-backend]");
      for (let i = 0; i < segBtns.length; i += 1) {
        const active = segBtns[i].getAttribute("data-host-backend") === hostEditorBackend;
        segBtns[i].classList.toggle("is-active", active);
        segBtns[i].setAttribute("aria-checked", active ? "true" : "false");
      }
    }
  }

  function openHostEditor(existing) {
    const freshExisting = existing ? hostStore.find(existing.id) || existing : null;
    editingHostId = freshExisting ? freshExisting.id : null;
    editingHostExistingToken =
      freshExisting && typeof freshExisting.apiToken === "string"
        ? freshExisting.apiToken.trim()
        : "";
    editingTokenCleared = false;
    hostModalHeading.textContent = freshExisting ? "Host Settings" : "Add Host";
    hostModalError.hidden = true;

    const hasDevProxy = typeof __VIBEPOLLO_DEV_PROXY__ !== "undefined" && __VIBEPOLLO_DEV_PROXY__;
    if (freshExisting) {
      hostEditorBackend = freshExisting.backend || BACKENDS.VIBEPOLLO_NATIVE;
      hostNameInput.value = freshExisting.name || "";
      hostUrlInput.value = freshExisting.baseUrl || "";
      hostTokenInput.value = "";
      hostWsIpInput.value = freshExisting.host || "192.168.1.100";
      hostWsPortInput.value = String(freshExisting.port || 8000);
    } else {
      hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
      hostNameInput.value = hasDevProxy ? "Vibepollo (Tailscale Proxy)" : "Vibepollo PC";
      hostUrlInput.value = hasDevProxy ? "/vibepollo-api" : "";
      hostTokenInput.value = "";
      hostWsIpInput.value = "";
      hostWsPortInput.value = "8000";
    }

    const hasSavedToken = Boolean(editingHostExistingToken);
    hostTokenInput.placeholder = hasSavedToken
      ? "•••••••• (Saved — enter new token to replace)"
      : "Paste token from Vibepollo Web UI -> API Tokens";
    if (hostClearTokenBtn) hostClearTokenBtn.hidden = !hasSavedToken;
    if (hostTokenSavedNote) {
      hostTokenSavedNote.textContent =
        "API token saved. Leave blank to keep your existing token, or enter a new token to replace it.";
      hostTokenSavedNote.hidden = !hasSavedToken;
    }

    if (hostScanStatus) {
      hostScanStatus.textContent = "";
      hostScanStatus.hidden = true;
    }
    manualTokenFallbackUrl = "";
    updateHostModalVisibility();
    hostModal.hidden = false;
    focusElementWithRing(hostNameInput);
  }

  function closeHostEditor() {
    lanScanGeneration += 1;
    lanScanRunning = false;
    qrPairModal.close(false);
    manualTokenFallbackUrl = "";
    if (hostScanLanBtn) hostScanLanBtn.disabled = false;
    if (hostScanStatus) hostScanStatus.hidden = true;
    hostModal.hidden = true;
    editingHostId = null;
    editingHostExistingToken = "";
    editingTokenCleared = false;
  }

  function startBridgeQrPairing(overrideUrl, overrideName) {
    const rawUrl = overrideUrl !== undefined ? overrideUrl : hostUrlInput ? hostUrlInput.value : "";
    const normalizedUrl = normalizeTypedBridgeUrl(rawUrl);
    if (!normalizedUrl) {
      hostModalError.textContent = "Enter a Vibepollo LAN Bridge URL (e.g. http://10.0.0.x:47991) or click Scan LAN first.";
      hostModalError.hidden = false;
      focusElementWithRing(hostUrlInput);
      return;
    }
    hostModalError.hidden = true;
    if (hostUrlInput) {
      hostUrlInput.value = normalizedUrl;
    }
    const nameHint =
      (overrideName !== undefined ? overrideName : hostNameInput ? hostNameInput.value : "").trim() ||
      "Vibepollo PC";
    qrPairModal.open(normalizedUrl, nameHint);
  }

  async function runLanBridgeScan() {
    if (lanScanRunning) return;
    const myGen = ++lanScanGeneration;
    lanScanRunning = true;
    if (hostScanLanBtn) hostScanLanBtn.disabled = true;
    if (hostScanStatus) {
      hostScanStatus.textContent = "Probing local LAN for Vibepollo Bridge (:47991)…";
      hostScanStatus.hidden = false;
    }

    try {
      const found = await scanLanForVibepolloBridge({
        typedHint: hostUrlInput ? hostUrlInput.value : "",
        port: 47991,
        storage: storage,
        savedHostsKey: adapter.storageKeys.hosts,
        detectPlatformSubnetSync: function () {
          return adapter.detectLocalSubnetSync();
        },
        detectPlatformSubnetAsync: function (timeoutMs) {
          return adapter.detectLocalSubnetAsync(timeoutMs);
        },
        onProgress: function (msg) {
          if (myGen !== lanScanGeneration || !hostScanStatus) return;
          hostScanStatus.textContent = msg;
        },
        isCancelled: function () {
          return myGen !== lanScanGeneration || hostModal.hidden;
        },
      });
      if (myGen !== lanScanGeneration || hostModal.hidden) return;

      if (found) {
        hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
        updateHostModalVisibility();
        hostNameInput.value = found.hostname || "Vibepollo PC";
        hostUrlInput.value = found.baseUrl;
        manualTokenFallbackUrl = "";
        if (hostScanStatus) {
          hostScanStatus.textContent =
            "Found " + found.hostname + " at " + found.baseUrl + "!";
        }
        showToast("LAN Bridge Found", found.hostname + " (" + found.baseUrl + ")", false);
        const alreadyHasToken = Boolean(
          (hostTokenInput && hostTokenInput.value.trim()) ||
            (editingHostExistingToken && !editingTokenCleared)
        );
        if (!alreadyHasToken) {
          startBridgeQrPairing(found.baseUrl, found.hostname);
        } else {
          focusElementWithRing(hostTokenInput);
        }
      } else if (hostScanStatus) {
        hostScanStatus.textContent =
          "No LAN bridge found on port 47991. Make sure vibepollo-lan-bridge is running on your Windows PC.";
      }
    } catch (err) {
      if (myGen === lanScanGeneration && hostScanStatus) {
        hostScanStatus.textContent = "LAN scan error: " + String((err && err.message) || err);
      }
    } finally {
      if (myGen === lanScanGeneration) {
        lanScanRunning = false;
        if (hostScanLanBtn) hostScanLanBtn.disabled = false;
      }
    }
  }

  function saveHostFromModal() {
    const backend = hostEditorBackend;
    const name = hostNameInput.value.trim();
    let candidate;
    let shouldClearToken = false;
    if (backend === BACKENDS.VIBEPOLLO_NATIVE) {
      const baseUrl = normalizeTypedBridgeUrl(hostUrlInput.value);
      if (!baseUrl) {
        hostModalError.textContent =
          "Enter a Vibepollo URL (e.g. /vibepollo-api, http://10.0.0.x:47991, or https://host:47990).";
        hostModalError.hidden = false;
        return;
      }
      hostUrlInput.value = baseUrl;
      const typedToken = hostTokenInput.value.trim();
      const existingRecord = editingHostId ? hostStore.find(editingHostId) : null;
      const existingToken =
        (existingRecord && existingRecord.apiToken) || editingHostExistingToken || "";
      const nextToken = typedToken
        ? typedToken
        : editingTokenCleared
          ? ""
          : existingToken;
      // Auto-trigger QR + 4-digit PIN pairing when a LAN bridge IP/URL is entered
      // with no token yet (unless the user already opted into manual fallback for this URL).
      const looksLikeLanBridge =
        /:47991\b/.test(baseUrl) || baseUrl === "/vibepollo-api";
      if (!nextToken && !editingTokenCleared && looksLikeLanBridge && manualTokenFallbackUrl !== baseUrl) {
        startBridgeQrPairing(baseUrl, name);
        return;
      }
      shouldClearToken = Boolean(editingTokenCleared && !typedToken);
      candidate = {
        id: editingHostId || undefined,
        backend: BACKENDS.VIBEPOLLO_NATIVE,
        name: name,
        baseUrl: baseUrl,
        apiToken: nextToken,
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

    const saved = hostStore.upsert(candidate, { clearToken: shouldClearToken });
    if (!saved) {
      hostModalError.textContent = "Invalid host settings.";
      hostModalError.hidden = false;
      return;
    }
    // Immediately sync in-memory activeHost & activeTransport Bearer token
    if (activeHost && (activeHost.id === saved.id || activeHost.baseUrl === saved.baseUrl)) {
      activeHost = saved;
      if (activeTransport && typeof activeTransport.setApiToken === "function") {
        activeTransport.setApiToken(saved.apiToken || "");
      }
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

    // Hydrate latest persisted host record (including saved apiToken) before connecting.
    const hydratedHost = (host && hostStore.find(host.id)) || host;
    activeHost = hydratedHost;
    const transport = createTransport(hydratedHost, {
      coverCache: coverCache,
      profileStore: profileStore,
      clientName: adapter.appName,
      isTizenWebView: IS_TIZEN_TV,
      isTvWebView: IS_TV_MODE,
      getLocalVideoCapabilities: function () {
        return probedLocalCapabilities;
      },
      getApiToken: function () {
        const latest = hydratedHost && hostStore.find(hydratedHost.id);
        return (latest && latest.apiToken) || (hydratedHost && hydratedHost.apiToken) || "";
      },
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
        console.log(adapter.logPrefix, msg);
      },
    });
    activeTransport = transport;

    const info = await transport.connect();
    activeConnectionInfo = info;
    activeApps = Array.isArray(info.apps) ? info.apps : [];
    hideWatchdogBanner();
    applyDynamicCapabilitiesToSettings();
    updateConnectionInfoUi("Connected");
    return info;
  }

  async function connectToHost(host) {
    hideWatchdogBanner();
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
      if (err && err.isVibepolloDown) {
        showWatchdogBanner(host, "connect", err.message);
        showToast("Waiting for Vibepollo", err.message, false);
        return;
      }
      setStatusMessage(String((err && err.message) || err), true);
      showToast("Connection Failed", String((err && err.message) || err), true);
    }
  }

  async function quickLaunchHost(host) {
    hideWatchdogBanner();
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
      if (err && err.isVibepolloDown) {
        showWatchdogBanner(host, "quick", err.message);
        showToast("Waiting for Vibepollo", err.message, false);
        return;
      }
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
    cachedAppCards = [];
    activeApps.forEach(function (app) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "app-card focusable";
      btn.setAttribute("data-app-id", String(app.id));

      const fallback = getAppFallbackArtwork(app);
      const runningBadge = app.running
        ? '<span class="app-running-badge"><span class="status-dot" aria-hidden="true"></span><span>Running</span></span>'
        : "";
      const runningDim = app.running
        ? '<div class="app-card-running-dim"><div class="app-play-circle">' + renderIcon("play", 24) + "</div></div>"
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
      cachedAppCards.push(btn);

      if (app.artworkAvailable && activeTransport && activeTransport.fetchAppCover) {
        activeTransport.fetchAppCover(app).then(function (objectUrl) {
          if (!objectUrl || !btn.isConnected) return;
          const art = btn.querySelector(".app-card-artwork");
          const img = document.createElement("img");
          img.alt = "";
          img.decoding = "async";
          img.width = 240;
          img.height = 307;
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
    applyDynamicCapabilitiesToSettings();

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
      else if (key === "hudMode") currentVal = prefs.hudMode || "off";
      else if (key === "stickMouseCurve") currentVal = prefs.stickMouseCurve || "balanced";
      else if (key === "emulatedController") currentVal = prefs.emulatedController || "xbox360";
      else if (key === "audioChannels") currentVal = String(prefs.audioChannels || 2);

      const btns = group.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        const active = btns[i].getAttribute("data-value") === currentVal;
        btns[i].classList.toggle("is-active", active);
        btns[i].setAttribute("aria-checked", active ? "true" : "false");
      }
    }

    // Sliders (Bitrate uses discrete host-clamped 10..120 Mbps step list)
    if (bitrateSlider) {
      const steps = getActiveBitrateSteps();
      const idx = findNearestBitrateIndex(steps, prefs.bitrateKbps || 30000);
      const effectiveKbps = steps[idx] || 30000;
      const mbps = Math.round(effectiveKbps / 1000);
      bitrateSlider.min = "0";
      bitrateSlider.max = String(Math.max(0, steps.length - 1));
      bitrateSlider.step = "1";
      bitrateSlider.value = String(idx);
      updateSliderTrackFill(bitrateSlider);
      if (bitrateSliderVal) bitrateSliderVal.textContent = String(mbps) + " Mbps";
      if (bitrateNicHint) {
        bitrateNicHint.textContent = HIGH_BITRATE_NIC_HINT;
        bitrateNicHint.hidden = effectiveKbps <= HIGH_BITRATE_NIC_THRESHOLD_KBPS;
      }
    }
    if (queueLimitSlider) {
      const ms = Math.min(100, Math.max(10, Number(prefs.queueLimitMs) || 30));
      queueLimitSlider.value = String(ms);
      updateSliderTrackFill(queueLimitSlider);
      if (queueLimitSliderVal) queueLimitSliderVal.textContent = String(ms) + " ms";
    }
    if (radialDelaySlider) {
      const delayMs = Math.min(1200, Math.max(300, Number(prefs.radialMenuDelayMs) || 500));
      radialDelaySlider.value = String(delayMs);
      updateSliderTrackFill(radialDelaySlider);
      if (radialDelayVal) radialDelayVal.textContent = (delayMs / 1000).toFixed(1) + "s";
    }
    if (stickDeadzoneSlider) {
      const dzPct = Math.min(25, Math.max(0, Math.round(Number(prefs.stickDeadzonePct))));
      stickDeadzoneSlider.value = String(isFinite(dzPct) ? dzPct : 5);
      updateSliderTrackFill(stickDeadzoneSlider);
      if (stickDeadzoneVal) stickDeadzoneVal.textContent = String(stickDeadzoneSlider.value) + "%";
    }
    if (stickMouseSpeedSlider) {
      const spd = Math.min(40, Math.max(5, Math.round(Number(prefs.stickMouseSpeed) || 15)));
      stickMouseSpeedSlider.value = String(spd);
      updateSliderTrackFill(stickMouseSpeedSlider);
      if (stickMouseSpeedVal) stickMouseSpeedVal.textContent = String(spd);
    }
    if (streamVolumeSlider) {
      const vol = Math.min(100, Math.max(0, Math.round(Number(prefs.streamVolume))));
      streamVolumeSlider.value = String(isFinite(vol) ? vol : 100);
      updateSliderTrackFill(streamVolumeSlider);
      if (streamVolumeVal) streamVolumeVal.textContent = String(streamVolumeSlider.value) + "%";
    }

    // Capsule switches
    if (hdrSwitch) hdrSwitch.setAttribute("aria-checked", prefs.hdr ? "true" : "false");
    if (multiControllerSwitch) {
      multiControllerSwitch.setAttribute("aria-checked", prefs.multiController !== false ? "true" : "false");
    }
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

    refreshConnectedControllerReadout();
    applyStreamVolume();
    updateConnectionInfoUi();
  }

  function updateHud(stats) {
    if (!stats || hudStats.hidden || prefs.hudMode === "off") return;
    const rawFps = typeof stats.decodedFps === "number" ? stats.decodedFps : stats.fps;
    const fpsStr = typeof rawFps === "number" && isFinite(rawFps) ? String(Math.round(rawFps)) : "--";
    const rttStr =
      typeof stats.rttMs === "number" && isFinite(stats.rttMs) ? stats.rttMs.toFixed(1) : "--";
    const jitterStr =
      typeof stats.jitterMs === "number" && isFinite(stats.jitterMs) ? stats.jitterMs.toFixed(1) : "--";
    const bitrateStr =
      typeof stats.bitrateMbps === "number" && isFinite(stats.bitrateMbps)
        ? stats.bitrateMbps.toFixed(1)
        : "--";

    const droppedCount =
      typeof stats.framesDropped === "number" && isFinite(stats.framesDropped)
        ? Math.max(0, Math.round(stats.framesDropped))
        : 0;

    if (hudCompact) {
      hudCompact.textContent =
        fpsStr +
        " fps · " +
        String(droppedCount) +
        " drop · " +
        rttStr +
        " ms · " +
        bitrateStr +
        " Mbps";
    }

    if (prefs.hudMode === "detailed") {
      const codecClean = stats.codec ? String(stats.codec).replace(/^video\//i, "") : "-";
      const w = stats.frameWidth || stats.width;
      const h = stats.frameHeight || stats.height;
      if (hudCodec) hudCodec.textContent = codecClean + (w && h ? " " + String(w) + "×" + String(h) : "");
      if (hudFps) hudFps.textContent = fpsStr + " (" + String(droppedCount) + " drop)";
      if (hudRtt) hudRtt.textContent = rttStr + " / " + jitterStr + " ms";
      if (hudBitrate) hudBitrate.textContent = bitrateStr + " Mbps";
      if (hudLoss) {
        hudLoss.textContent =
          typeof stats.packetLossPct === "number" && isFinite(stats.packetLossPct)
            ? stats.packetLossPct.toFixed(2) + "%"
            : "0.00%";
      }
      if (hudDecode) {
        hudDecode.textContent =
          typeof stats.decodeTimeMs === "number" && isFinite(stats.decodeTimeMs)
            ? stats.decodeTimeMs.toFixed(2) + " ms"
            : "-";
      }
      if (hudPacing) hudPacing.textContent = String(stats.pacingMode || prefs.videoPacingMode || "latency");
    }
  }

  async function tryPlayVideo() {
    videoEl.muted = false;
    applyStreamVolume();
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
    const hostCaps = getActiveHostCapabilities();
    const fpsGuard = guardTizenResolutionFps(dims.width, dims.height, Number(prefs.fps) || 60, {
      isTizen: IS_TIZEN_TV,
      maxHostFps: getMaxHostFpsForResolution(hostCaps, dims.width, dims.height),
    });
    const streamConfig = {
      width: dims.width,
      height: dims.height,
      fps: fpsGuard.fps,
      codec: prefs.codec || "h264",
      hdr: Boolean(prefs.hdr),
      bitrateKbps: Number(prefs.bitrateKbps) || 30000,
      videoPacingMode: prefs.videoPacingMode || "latency",
      queueLimitMs: Number(prefs.queueLimitMs) || 30,
      audioChannels: Number(prefs.audioChannels) || 2,
      playAudioOnPc: Boolean(prefs.playAudioOnPc),
      resume: opts.resume !== undefined ? Boolean(opts.resume) : Boolean(app.running),
      forceLaunch: Boolean(opts.forceLaunch),
    };

    let notifiedDisplayWait = false;
    try {
      await activeTransport.startSession(app, streamConfig, {
        getGamepadRuntimeOptions: function () {
          return {
            radialMenuDelayMs: Number(prefs.radialMenuDelayMs) || 500,
            stickMouseSpeed: Number(prefs.stickMouseSpeed) || 15,
            stickMouseCurve: prefs.stickMouseCurve || "balanced",
            multiController: prefs.multiController !== false,
            emulatedController: prefs.emulatedController || "xbox360",
            stickDeadzone: (Number(prefs.stickDeadzonePct) || 0) / 100,
          };
        },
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
          refreshConnectedControllerReadout();
          if (inputControllerName && names && names.length > 0) {
            inputControllerName.textContent = names.join(", ");
          }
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
    qrPairModal.close(false);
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
  if (watchdogRetryBtn) {
    watchdogRetryBtn.addEventListener("click", function () {
      const retry = pendingWatchdogRetry;
      if (!retry || !retry.host) {
        hideWatchdogBanner();
        return;
      }
      if (retry.mode === "quick") {
        quickLaunchHost(retry.host);
      } else {
        connectToHost(retry.host);
      }
    });
  }
  settingsButton.addEventListener("click", function () {
    previousView = currentView === "settings" ? "hosts" : currentView;
    setView("settings", false);
  });

  // Wire Host Editor Modal (One UI Segmented Backend + Scan LAN)
  if (hostBackendSegment) {
    const backendBtns = hostBackendSegment.querySelectorAll("[data-host-backend]");
    for (let i = 0; i < backendBtns.length; i += 1) {
      (function (btn) {
        btn.addEventListener("click", function () {
          hostEditorBackend = btn.getAttribute("data-host-backend") || BACKENDS.VIBEPOLLO_NATIVE;
          updateHostModalVisibility();
        });
      })(backendBtns[i]);
    }
  }
  if (hostScanLanBtn) {
    hostScanLanBtn.addEventListener("click", runLanBridgeScan);
  }
  if (hostPairQrBtn) {
    hostPairQrBtn.addEventListener("click", function () {
      manualTokenFallbackUrl = "";
      startBridgeQrPairing();
    });
  }
  if (hostClearTokenBtn) {
    hostClearTokenBtn.addEventListener("click", function () {
      editingTokenCleared = true;
      hostTokenInput.value = "";
      hostTokenInput.placeholder = "Token will be cleared when you click Save Host";
      hostClearTokenBtn.hidden = true;
      if (hostTokenSavedNote) {
        hostTokenSavedNote.textContent =
          "Token marked for removal. Paste a new token or click Save Host to clear it.";
        hostTokenSavedNote.hidden = false;
      }
      focusElementWithRing(hostTokenInput);
    });
  }
  hostModalCancel.addEventListener("click", closeHostEditor);
  hostModalSave.addEventListener("click", saveHostFromModal);

  // Wire Conflict, Display-Lock, Pair & Exit Modals
  conflictCancelBtn.addEventListener("click", closeConflictModal);
  conflictForceBtn.addEventListener("click", forceQuitAndLaunchConflictApp);
  displayLockCancelBtn.addEventListener("click", closeDisplayLockModal);
  displayLockRestartBtn.addEventListener("click", forceRestartAndRetryApp);
  pairModalCancel.addEventListener("click", function () {
    pairModal.hidden = true;
  });
  if (exitAppCancelBtn) {
    exitAppCancelBtn.addEventListener("click", closeExitModal);
  }
  if (exitAppConfirmBtn) {
    exitAppConfirmBtn.addEventListener("click", confirmExitApp);
  }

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

  // 2-Column Settings Category Rail is wired by settingsNav (createSettingsNavigator).

  // Wire One UI Segmented Pill Selectors in Settings
  const allSegGroups = settingsScreen.querySelectorAll(".oneui-segment[data-segment]");
  for (let g = 0; g < allSegGroups.length; g += 1) {
    (function (group) {
      const key = group.getAttribute("data-segment");
      const btns = group.querySelectorAll(".oneui-seg-btn");
      for (let i = 0; i < btns.length; i += 1) {
        (function (btn) {
          btn.addEventListener("click", function () {
            if (btn.disabled || btn.getAttribute("aria-disabled") === "true") {
              return;
            }
            const val = btn.getAttribute("data-value");
            if (key === "resolution") {
              const normalized = normalizeResolutionValue(val);
              prefs.resolution = normalized;
              if (!prefs.bitrateManual) {
                const preset = RESOLUTION_PRESETS[normalized];
                if (preset && preset.recommendedBitrateKbps) {
                  prefs.bitrateKbps = preset.recommendedBitrateKbps;
                }
              }
            }
            else if (key === "fps") prefs.fps = Number(val) || 60;
            else if (key === "codec") prefs.codec = val;
            else if (key === "videoPacingMode") prefs.videoPacingMode = val;
            else if (key === "hudMode") {
              prefs.hudMode = val;
              applyHudVisibility();
            } else if (key === "stickMouseCurve") prefs.stickMouseCurve = val;
            else if (key === "emulatedController") prefs.emulatedController = val;
            else if (key === "audioChannels") prefs.audioChannels = Number(val) || 2;
            savePrefs();
            syncSettingsUi();
          });
        })(btns[i]);
      }
    })(allSegGroups[g]);
  }

  // Wire One UI Horizontal Step Sliders in Settings
  bitrateSlider.addEventListener("input", function () {
    const steps = getActiveBitrateSteps();
    const idx = Math.min(steps.length - 1, Math.max(0, Math.round(Number(bitrateSlider.value) || 0)));
    const kbps = steps[idx] || 30000;
    const mbps = Math.round(kbps / 1000);
    prefs.bitrateKbps = kbps;
    prefs.bitrateManual = true;
    if (bitrateSliderVal) bitrateSliderVal.textContent = String(mbps) + " Mbps";
    if (bitrateNicHint) {
      bitrateNicHint.textContent = HIGH_BITRATE_NIC_HINT;
      bitrateNicHint.hidden = kbps <= HIGH_BITRATE_NIC_THRESHOLD_KBPS;
    }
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

  if (radialDelaySlider) {
    radialDelaySlider.addEventListener("input", function () {
      const ms = Number(radialDelaySlider.value) || 500;
      prefs.radialMenuDelayMs = ms;
      if (radialDelayVal) radialDelayVal.textContent = (ms / 1000).toFixed(1) + "s";
      updateSliderTrackFill(radialDelaySlider);
      savePrefs();
    });
  }

  if (stickDeadzoneSlider) {
    stickDeadzoneSlider.addEventListener("input", function () {
      const pct = Math.min(25, Math.max(0, Number(stickDeadzoneSlider.value) || 0));
      prefs.stickDeadzonePct = pct;
      if (stickDeadzoneVal) stickDeadzoneVal.textContent = String(pct) + "%";
      updateSliderTrackFill(stickDeadzoneSlider);
      // Sync innerDeadzone directly with the active controller profile
      const pad = firstConnectedGamepad();
      const id = pad ? pad.id : "default";
      const cur = profileStore.getProfile(id);
      if (cur) {
        profileStore.setProfile(id, Object.assign({}, cur, { innerDeadzone: pct / 100 }));
      }
      savePrefs();
    });
  }

  if (stickMouseSpeedSlider) {
    stickMouseSpeedSlider.addEventListener("input", function () {
      const spd = Math.min(40, Math.max(5, Number(stickMouseSpeedSlider.value) || 15));
      prefs.stickMouseSpeed = spd;
      if (stickMouseSpeedVal) stickMouseSpeedVal.textContent = String(spd);
      updateSliderTrackFill(stickMouseSpeedSlider);
      savePrefs();
    });
  }

  if (streamVolumeSlider) {
    streamVolumeSlider.addEventListener("input", function () {
      const vol = Math.min(100, Math.max(0, Number(streamVolumeSlider.value) || 0));
      prefs.streamVolume = vol;
      if (streamVolumeVal) streamVolumeVal.textContent = String(vol) + "%";
      updateSliderTrackFill(streamVolumeSlider);
      applyStreamVolume();
      savePrefs();
    });
  }

  // Wire One UI Capsule Switches in Settings
  hdrSwitch.addEventListener("click", function () {
    if (hdrSwitch.disabled || hdrSwitch.getAttribute("aria-disabled") === "true") {
      return;
    }
    prefs.hdr = !prefs.hdr;
    savePrefs();
    syncSettingsUi();
  });

  if (multiControllerSwitch) {
    multiControllerSwitch.addEventListener("click", function () {
      prefs.multiController = !(prefs.multiController !== false);
      savePrefs();
      syncSettingsUi();
    });
  }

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
      isCurrentlySwapped ? "Standard A/B X/Y restored" : "Swapped A/B & X/Y (Nintendo)",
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

    const isBackKey =
      adapter.isBackKeyEvent(ev) ||
      (!isTyping && (ev.key === "Backspace" || ev.keyCode === 8));

    if (isBackKey) {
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

  // Host store hydrates automatically from `voidlink_tizen_hosts_v1` (with migration &
  // non-destructive dev-proxy seeding only when no hosts exist).
  applyDynamicCapabilitiesToSettings();
  syncSettingsUi();
  setView("hosts", false);

  // Non-destructive pre-pair hook: silently checks for `./bootstrap-host.json`
  // embedded in bridge-signed TV packages without blocking initial render.
  loadBootstrapHostFromUrl(hostStore)
    .then(function (result) {
      if (result && result.applied && currentView === "hosts") {
        renderHosts();
        focusInitialForView("hosts");
      }
    })
    .catch(function () {});

  return {
    adapter: adapter,
    hostStore: hostStore,
    profileStore: profileStore,
    coverCache: coverCache,
  };
}
