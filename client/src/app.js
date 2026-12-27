/**
 * VoidLink-Tizen Client Application Controller (Chrome 85 / Tizen 6.5–10)
 *
 * Primary backend:   Native Nonary/Vibepollo WebRTC (:47990 / LAN Bridge :47991 / Vite /vibepollo-api)
 * Secondary backend: WS Port 8000 (tsoas Gateway v1 / OpenstreamCo Direct WebRTC v2)
 */

import {
  BACKENDS,
  createCoverCache,
  createHostStore,
  createTransport,
} from "./transport/index.js";
import { probeLocalVideoCapabilities } from "./webrtc/index.js";
import {
  createGamepadProfileStore,
  createRemoteCollisionGuard,
  createUiGamepadNavigator,
  focusElementWithRing,
  isTizenBackEvent,
} from "./input/index.js";
import {
  createPickerController,
  createRemapperModal,
  createVoidLinkToolbox,
  updatePickerTriggerLabel,
} from "./voidlink-ui/index.js";

const PREFS_STORAGE_KEY = "voidlink.tizen.prefs.v1";

const DEFAULT_PREFS = {
  resolution: "1920x1080",
  fps: 60,
  codec: "hevc",
  hdr: false,
  bitrateKbps: 30000,
  videoPacingMode: "latency",
  queueLimitMs: 30,
  showHud: false,
};

const PACING_OPTIONS = [
  { value: "latency", label: "Latency (Lowest — playout-delay=0)" },
  { value: "balanced", label: "Balanced (Low-latency queue)" },
  { value: "smoothness", label: "Smoothness (TV jitter buffer)" },
];

const QUEUE_LIMIT_OPTIONS = [
  { value: "20", label: "20 ms" },
  { value: "30", label: "30 ms" },
  { value: "50", label: "50 ms" },
  { value: "100", label: "100 ms" },
];

const HUD_OPTIONS = [
  { value: "false", label: "Off" },
  { value: "true", label: "On" },
];

const HOST_BACKEND_OPTIONS = [
  { value: BACKENDS.VIBEPOLLO_NATIVE, label: "Vibepollo Native WebRTC (:47990 / LAN :47991)" },
  { value: BACKENDS.WS_GATEWAY, label: "WS 8000 Gateway (tsoas v1 / OpenstreamCo v2)" },
];

function findOptionLabel(options, value, fallback) {
  const match = options.find(function (o) { return String(o.value) === String(value); });
  return match ? match.label : fallback;
}

function createApp() {
  const storage =
    typeof window !== "undefined" && window.DurableStorage
      ? window.DurableStorage.create({ log: logLine })
      : window.localStorage;

  const hostStore = createHostStore(storage);
  const profileStore = createGamepadProfileStore(storage);
  const coverCache = createCoverCache();

  // DOM references
  const videoEl = document.getElementById("video");
  const homeScreen = document.getElementById("home-screen");
  const topTitle = document.getElementById("top-title");
  const topBackButton = document.getElementById("top-back-button");
  const settingsButton = document.getElementById("settings-button");
  const gatewayScreen = document.getElementById("gateway-screen");
  const gatewayGrid = document.getElementById("gateway-grid");
  const gatewayEmptyState = document.getElementById("gateway-empty-state");
  const homeMessage = document.getElementById("home-message");
  const applicationsScreen = document.getElementById("applications-screen");
  const applicationsGrid = document.getElementById("applications-grid");
  const settingsScreen = document.getElementById("settings-screen");
  const launchingScreen = document.getElementById("launching-screen");
  const launchingAppEl = document.getElementById("launching-app");
  const launchingStatusEl = document.getElementById("launching-status");
  const streamingScreen = document.getElementById("streaming-screen");
  const streamMenuEl = document.getElementById("stream-menu");
  const hudStats = document.getElementById("hud-stats");
  const stickMouseBadge = document.getElementById("stick-mouse-badge");
  const toastRegion = document.getElementById("toast-region");
  const playbackPrompt = document.getElementById("playback-prompt");

  // Shared controller-native picker overlay
  const picker = createPickerController(document.getElementById("picker-popover"));

  // Settings picker triggers (zero native <select>)
  const resolutionBtn = document.getElementById("resolution-btn");
  const fpsBtn = document.getElementById("fps-btn");
  const codecBtn = document.getElementById("codec-btn");
  const hdrBtn = document.getElementById("hdr-btn");
  const bitrateBtn = document.getElementById("bitrate-btn");
  const videoPathBtn = document.getElementById("video-path-btn");
  const queueLimitBtn = document.getElementById("queue-limit-btn");
  const hudToggleBtn = document.getElementById("performance-overlay-btn");
  const openRemapperSettingsBtn = document.getElementById("open-remapper-settings-btn");
  const connectionHostName = document.getElementById("connection-gateway-name");
  const connectionHostAddr = document.getElementById("connection-gateway-address");
  const connectionBackend = document.getElementById("connection-sunshine-state");
  const connectionWebRtcState = document.getElementById("connection-webrtc-state");
  const inputControllerName = document.getElementById("input-controller-name");

  // Host Editor modal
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
  const hostSaveButton = document.getElementById("host-editor-save");
  const hostCancelButton = document.getElementById("host-editor-cancel");

  // Active-Session Conflict modal
  const conflictModal = document.getElementById("session-conflict-dialog");
  const conflictSummary = document.getElementById("conflict-summary");
  const conflictServerError = document.getElementById("conflict-server-error");
  const conflictCancelBtn = document.getElementById("conflict-cancel-btn");
  const conflictForceBtn = document.getElementById("conflict-force-btn");

  // Pairing PIN modal (secondary WS 8000 v2 hosts)
  const pairModal = document.getElementById("gateway-pair-dialog");
  const pairPinDisplay = document.getElementById("pair-pin-display");
  const pairCancelButton = document.getElementById("gateway-pair-cancel");

  // Remapper modal root
  const remapperModalEl = document.getElementById("remapper-dialog");

  // HUD fields
  const hudFields = {
    path: document.getElementById("hud-path"),
    codec: document.getElementById("hud-codec"),
    bitrate: document.getElementById("hud-bitrate"),
    fps: document.getElementById("hud-fps"),
    rtt: document.getElementById("hud-rtt"),
    decode: document.getElementById("hud-decode"),
    playout: document.getElementById("hud-playout"),
  };

  let currentView = "hosts"; // hosts | apps | settings | launching | streaming
  let prefs = loadPrefs();
  let localVideoCaps = {
    h264: { supported: true, hdr: false },
    hevc: { supported: false, hdr: false },
    av1: { supported: false, hdr: false },
  };
  let settingsChoices = {
    resolutions: [],
    frameRates: [],
    codecs: [],
    hdrOptions: [],
    bitrates: [],
  };
  let hostEditorBackend = BACKENDS.VIBEPOLLO_NATIVE;
  let activeHost = null;
  let activeTransport = null;
  let activeConnectionInfo = null;
  let activeApps = [];
  let editingHostId = null;
  let isStreaming = false;
  let activeStreamApp = null;
  let pendingConflictApp = null;
  let stickMouseActive = false;

  function logLine(message) {
    try {
      console.log("[VoidLink-Tizen]", message);
    } catch (_err) {}
  }

  function loadPrefs() {
    try {
      const raw = storage ? storage.getItem(PREFS_STORAGE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && !parsed.videoPacingMode && parsed.videoPath) {
          parsed.videoPacingMode =
            parsed.videoPath === "smooth"
              ? "smoothness"
              : parsed.videoPath === "queue"
                ? "balanced"
                : "latency";
        }
        return Object.assign({}, DEFAULT_PREFS, parsed);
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
    }, 4500);
  }

  function setStatusMessage(text, isError) {
    if (!homeMessage) return;
    homeMessage.textContent = text || "";
    homeMessage.className = "page-message" + (isError ? " error" : "");
  }

  function isOverlayOpen() {
    return (
      picker.isOpen() ||
      toolbox.isOpen() ||
      remapperModal.isOpen() ||
      !hostModal.hidden ||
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
      if (toolbox.isOpen()) {
        const firstBtn = streamMenuEl.querySelector(".tb-fav-pill, #tb-resume-btn");
        if (firstBtn) focusElementWithRing(firstBtn);
      } else if (currentView === "settings" && openRemapperSettingsBtn) {
        focusElementWithRing(openRemapperSettingsBtn);
      }
    },
  });

  const toolbox = createVoidLinkToolbox({
    rootEl: streamMenuEl,
    storage: storage,
    picker: picker,
    onRequestIdr: function () {
      if (activeTransport && activeTransport.requestKeyframe()) {
        showToast("IDR / Resync", "Sent instant keyframe request.", false);
      } else {
        showToast("IDR unavailable", "Current backend does not support client IDR requests.", true);
      }
      toolbox.close();
    },
    onToggleStickMouse: function () {
      const engine = activeTransport && activeTransport.getGamepadEngine ? activeTransport.getGamepadEngine() : null;
      if (!engine) return;
      const next = engine.toggleStickMouseMode();
      stickMouseActive = next;
      stickMouseBadge.hidden = !isStreaming || !next;
      toolbox.updateState({ stickMouse: next });
      showToast("Stick-Mouse Mode", next ? "Enabled (A=Left, B=Right, D-Pad=Scroll)" : "Disabled", false);
      toolbox.close();
    },
    onToggleHud: function () {
      prefs.showHud = !prefs.showHud;
      savePrefs();
      hudStats.hidden = !isStreaming || !prefs.showHud;
      toolbox.updateState({ showHud: prefs.showHud });
      toolbox.close();
    },
    onOpenRemapper: function () {
      remapperModal.open();
    },
    onApplyReconnect: function (newCfg) {
      prefs.resolution = newCfg.resolution || prefs.resolution;
      prefs.fps = Number(newCfg.fps) || prefs.fps;
      prefs.hdr = Boolean(newCfg.hdr);
      prefs.bitrateKbps = Number(newCfg.bitrateKbps) || prefs.bitrateKbps;
      prefs.videoPacingMode = newCfg.videoPacingMode || prefs.videoPacingMode;
      savePrefs();
      toolbox.close();
      if (activeStreamApp) {
        const target = Object.assign({}, activeStreamApp, { running: true });
        showToast("Reconnecting", "Applying " + prefs.resolution + " @ " + String(prefs.fps) + " fps…", false);
        launchApp(target, { resume: true, forceLaunch: true });
      }
    },
    onDisconnect: function () {
      toolbox.close();
      stopStream(false);
    },
    onQuitHostApp: function () {
      toolbox.close();
      stopStream(true);
    },
  });

  function openToolbox() {
    if (!isStreaming) return;
    const caps = activeConnectionInfo && activeConnectionInfo.capabilities;
    const maxBitrate =
      caps && Array.isArray(caps.bitratesKbps) && caps.bitratesKbps.length > 0
        ? caps.bitratesKbps[caps.bitratesKbps.length - 1]
        : 120000;
    const hdrSupported = Boolean(
      (prefs.codec === "hevc" && localVideoCaps.hevc.hdr) ||
        (prefs.codec === "av1" && localVideoCaps.av1.hdr)
    );
    toolbox.open(
      {
        resolution: prefs.resolution,
        fps: prefs.fps,
        hdr: prefs.hdr,
        bitrateKbps: prefs.bitrateKbps,
        videoPacingMode: prefs.videoPacingMode,
      },
      {
        stickMouse: stickMouseActive,
        showHud: prefs.showHud,
        appTitle: activeStreamApp ? activeStreamApp.title : "Stream",
        transportLabel:
          (activeConnectionInfo && activeConnectionInfo.protocolLabel) || "Vibepollo Native",
        hdrSupported: hdrSupported,
        maxBitrateKbps: maxBitrate,
      }
    );
  }

  function handleBackAction() {
    // Highest priority: backing out of an open picker NEVER closes the parent Toolbox/Modal!
    if (picker.isOpen()) {
      picker.close();
      return;
    }
    if (remapperModal.isOpen()) {
      if (!remapperModal.cancelCapture()) {
        remapperModal.close();
      }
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
    if (isStreaming) {
      if (toolbox.isOpen()) {
        toolbox.close();
      } else {
        openToolbox();
      }
      return;
    }
    if (currentView === "launching") {
      stopStream(false);
      return;
    }
    if (currentView === "settings") {
      setView(activeTransport ? "apps" : "hosts");
      return;
    }
    if (currentView === "apps") {
      setView("hosts");
    }
  }

  const uiGamepadNav = createUiGamepadNavigator({
    isUiActive: function () {
      return !isStreaming || isOverlayOpen();
    },
    isCaptureMode: function () {
      return remapperModal.isCapturing();
    },
    onBack: handleBackAction,
    onActivity: function () {
      remoteGuard.markGamepadActivity();
    },
  });
  uiGamepadNav.start();

  function setView(nextView) {
    picker.close();
    currentView = nextView;
    const streaming = nextView === "streaming";
    isStreaming = streaming;
    remoteGuard.setGamepadPollingActive(streaming);

    // 10-foot zero-copy rule: hide all UI layers during active playback.
    homeScreen.hidden = nextView === "launching" || streaming;
    launchingScreen.hidden = nextView !== "launching";
    streamingScreen.hidden = !streaming;
    videoEl.hidden = !streaming;

    gatewayScreen.hidden = nextView !== "hosts";
    applicationsScreen.hidden = nextView !== "apps";
    settingsScreen.hidden = nextView !== "settings";
    topBackButton.hidden = nextView === "hosts";

    if (nextView === "hosts") {
      topTitle.textContent = "VoidLink-Tizen";
      renderHosts();
    } else if (nextView === "apps") {
      topTitle.textContent =
        (activeConnectionInfo && activeConnectionInfo.hostName) ||
        (activeHost && activeHost.name) ||
        "Applications";
      renderApps();
    } else if (nextView === "settings") {
      topTitle.textContent = "Settings";
      syncSettingsUi();
    }

    if (streaming) {
      toolbox.close();
      hudStats.hidden = !prefs.showHud;
      stickMouseBadge.hidden = !stickMouseActive;
    } else {
      toolbox.close();
      hudStats.hidden = true;
      stickMouseBadge.hidden = true;
      stickMouseActive = false;
      playbackPrompt.hidden = true;
    }
  }

  function renderHosts() {
    const hosts = hostStore.list();
    gatewayGrid.innerHTML = "";
    gatewayEmptyState.hidden = hosts.length > 0;

    hosts.forEach(function (host) {
      const card = document.createElement("div");
      card.className = "gateway-card focusable";
      card.setAttribute("tabindex", "0");
      card.setAttribute("role", "button");

      const isNative = host.backend === BACKENDS.VIBEPOLLO_NATIVE;
      const addrLabel = isNative
        ? host.baseUrl
        : "ws://" + host.host + ":" + String(host.port || 8000);
      const tokenNote = isNative
        ? host.apiToken
          ? "Token saved"
          : "No API token set"
        : host.clientId
          ? "Paired"
          : "WS 8000";

      card.innerHTML =
        '<span class="gateway-icon" aria-hidden="true"></span>' +
        '<span class="gateway-name"></span>' +
        '<span class="host-badge"></span>' +
        '<span class="gateway-address"></span>' +
        '<span class="gateway-status-line"><span class="status-dot"></span><span class="host-token-note"></span></span>' +
        '<div class="host-card-actions">' +
        '<button type="button" class="host-mini-btn focusable" data-action="edit">Edit</button>' +
        '<button type="button" class="host-mini-btn is-danger focusable" data-action="remove">Remove</button>' +
        "</div>";

      card.querySelector(".gateway-name").textContent = host.name;
      const badge = card.querySelector(".host-badge");
      badge.textContent = isNative ? "Vibepollo Native" : "WS 8000 Gateway";
      if (!isNative) badge.className += " is-secondary";
      card.querySelector(".gateway-address").textContent = addrLabel;
      card.querySelector(".host-token-note").textContent = tokenNote;
      if (isNative && host.apiToken) {
        card.querySelector(".status-dot").className += " is-connected";
      }

      card.addEventListener("click", function (ev) {
        const actionBtn = ev.target && ev.target.closest ? ev.target.closest("[data-action]") : null;
        if (actionBtn) {
          ev.stopPropagation();
          const action = actionBtn.getAttribute("data-action");
          if (action === "edit") {
            openHostEditor(host);
          } else if (action === "remove") {
            hostStore.remove(host.id);
            renderHosts();
          }
          return;
        }
        connectToHost(host);
      });

      card.addEventListener("keydown", function (ev) {
        if ((ev.key === "Enter" || ev.keyCode === 13) && ev.target === card) {
          ev.preventDefault();
          connectToHost(host);
        }
      });

      gatewayGrid.appendChild(card);
    });

    const addCard = document.createElement("button");
    addCard.type = "button";
    addCard.className = "gateway-card gateway-add-card focusable";
    addCard.innerHTML =
      '<span class="gateway-add-symbol" aria-hidden="true">+</span>' +
      '<span class="gateway-name">Add Host</span>' +
      '<span class="gateway-address">Vibepollo :47990 / LAN :47991 / WS :8000</span>';
    addCard.addEventListener("click", function () {
      openHostEditor(null);
    });
    gatewayGrid.appendChild(addCard);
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
    hostModalHeading.textContent = existing ? "Edit Host" : "Add Host";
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
    showToast("Host saved", saved.name, false);
  }

  function openConflictModal(app, conflictErr) {
    pendingConflictApp = app;
    const activeName = conflictErr && conflictErr.activeAppName
      ? conflictErr.activeAppName
      : "another session";
    conflictSummary.textContent =
      'Cannot launch "' +
      app.title +
      '" because "' +
      activeName +
      '" is currently active on the host.';
    conflictServerError.textContent =
      (conflictErr && (conflictErr.serverError || conflictErr.message)) ||
      "RTSP session already active";
    conflictModal.hidden = false;
    focusElementWithRing(conflictForceBtn);
  }

  function closeConflictModal() {
    conflictModal.hidden = true;
    pendingConflictApp = null;
  }

  async function forceQuitAndRetryLaunch() {
    const app = pendingConflictApp;
    closeConflictModal();
    if (!app || !activeTransport) return;

    launchingAppEl.textContent = app.title;
    launchingStatusEl.textContent = "Stopping active host session…";
    setView("launching");

    try {
      if (typeof activeTransport.forceQuitActiveSession === "function") {
        await activeTransport.forceQuitActiveSession();
      } else {
        await activeTransport.stopHostApp();
      }
      await launchApp(Object.assign({}, app, { running: false }), { forceLaunch: true, resume: false });
    } catch (err) {
      const msg = (err && err.message) || String(err);
      showToast("Force quit failed", msg, true);
      setView("apps");
    }
  }

  async function connectToHost(host) {
    setStatusMessage("Connecting to " + host.name + "…", false);
    if (activeTransport) {
      try {
        await activeTransport.disconnect();
      } catch (_err) {}
      activeTransport = null;
    }
    coverCache.revokeAll();

    const transport = createTransport(host, {
      log: logLine,
      coverCache: coverCache,
      profileStore: profileStore,
      onCredentialsUpdated: function (clientId, clientSecret) {
        hostStore.upsert(
          Object.assign({}, host, { clientId: clientId, clientSecret: clientSecret })
        );
      },
      onPairingPin: function (pin) {
        if (pin) {
          pairPinDisplay.textContent = pin;
          pairModal.hidden = false;
        } else {
          pairModal.hidden = true;
        }
      },
    });

    try {
      const info = await transport.connect();
      pairModal.hidden = true;
      activeHost = host;
      activeTransport = transport;
      activeConnectionInfo = info;
      activeApps = info.apps || [];
      setStatusMessage("", false);

      connectionHostName.textContent = info.hostName || host.name;
      connectionHostAddr.textContent =
        host.backend === BACKENDS.VIBEPOLLO_NATIVE
          ? host.baseUrl
          : "ws://" + host.host + ":" + String(host.port || 8000);
      connectionBackend.textContent = info.protocolLabel || host.backend;

      syncSettingsUi();
      setView("apps");
    } catch (err) {
      pairModal.hidden = true;
      const msg = (err && err.message) || String(err);
      setStatusMessage(msg, true);
      showToast("Connection failed", msg, true);
    }
  }

  function renderApps() {
    applicationsGrid.innerHTML = "";
    if (!activeApps || activeApps.length === 0) {
      const empty = document.createElement("p");
      empty.className = "page-message";
      empty.textContent = "No applications returned by host.";
      applicationsGrid.appendChild(empty);
      return;
    }

    activeApps.forEach(function (app) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "application-card focusable";

      const artBox = document.createElement("div");
      artBox.className = "application-art fallback";
      artBox.textContent = (app.title || "?").slice(0, 1).toUpperCase();

      if (app.running) {
        const badge = document.createElement("span");
        badge.className = "application-running";
        badge.textContent = "Running / Resume";
        artBox.appendChild(badge);
      }

      const titleBar = document.createElement("span");
      titleBar.className = "application-title-bar";
      titleBar.textContent = app.title;

      card.appendChild(artBox);
      card.appendChild(titleBar);

      card.addEventListener("click", function () {
        launchApp(app);
      });

      applicationsGrid.appendChild(card);

      if (activeTransport && typeof activeTransport.fetchAppCover === "function") {
        activeTransport.fetchAppCover(app).then(function (objectUrl) {
          if (!objectUrl) return;
          const img = document.createElement("img");
          img.alt = app.title;
          img.src = objectUrl;
          artBox.className = "application-art has-artwork";
          artBox.textContent = "";
          artBox.appendChild(img);
          if (app.running) {
            const badge = document.createElement("span");
            badge.className = "application-running";
            badge.textContent = "Running / Resume";
            artBox.appendChild(badge);
          }
        });
      }
    });
  }

  function syncSettingsUi() {
    const caps = activeConnectionInfo && activeConnectionInfo.capabilities;
    const modes =
      caps && Array.isArray(caps.videoModes) && caps.videoModes.length > 0
        ? caps.videoModes
        : [
            { width: 1280, height: 720, frameRates: [60], codecs: ["h264", "hevc"], hdrCodecs: [], defaultBitrateKbps: 12000 },
            { width: 1920, height: 1080, frameRates: [60, 120], codecs: ["h264", "hevc"], hdrCodecs: ["hevc"], defaultBitrateKbps: 20000 },
            { width: 2560, height: 1440, frameRates: [60, 120], codecs: ["hevc"], hdrCodecs: ["hevc"], defaultBitrateKbps: 35000 },
            { width: 3840, height: 2160, frameRates: [60, 120], codecs: ["hevc"], hdrCodecs: ["hevc"], defaultBitrateKbps: 60000 },
          ];

    const resItems = modes.map(function (m) {
      const val = String(m.width) + "x" + String(m.height);
      return { value: val, label: String(m.width) + " × " + String(m.height) };
    });
    if (!resItems.some(function (r) { return r.value === prefs.resolution; })) {
      prefs.resolution = resItems[0].value;
    }
    settingsChoices.resolutions = resItems;
    updatePickerTriggerLabel(resolutionBtn, findOptionLabel(resItems, prefs.resolution, prefs.resolution));

    const activeMode =
      modes.find(function (m) {
        return String(m.width) + "x" + String(m.height) === prefs.resolution;
      }) || modes[0];

    const rates =
      Array.isArray(activeMode.frameRates) && activeMode.frameRates.length > 0
        ? activeMode.frameRates
        : [60];
    if (rates.indexOf(Number(prefs.fps)) === -1) {
      prefs.fps = rates.indexOf(60) !== -1 ? 60 : rates[0];
    }
    settingsChoices.frameRates = rates.map(function (r) {
      return { value: String(r), label: String(r) + " fps" };
    });
    updatePickerTriggerLabel(fpsBtn, String(prefs.fps) + " fps");

    const hostCodecs = Array.isArray(activeMode.codecs) ? activeMode.codecs : ["h264", "hevc"];
    const filteredCodecs = hostCodecs.filter(function (c) {
      if (c === "av1") return localVideoCaps.av1.supported;
      if (c === "hevc") return localVideoCaps.hevc.supported;
      return true;
    });
    const codecChoices = filteredCodecs.length > 0 ? filteredCodecs : ["h264"];
    if (codecChoices.indexOf(prefs.codec) === -1) {
      prefs.codec = codecChoices.indexOf("hevc") !== -1 ? "hevc" : codecChoices[0];
    }
    const codecLabels = { h264: "H.264", hevc: "HEVC (H.265)", av1: "AV1" };
    settingsChoices.codecs = codecChoices.map(function (c) {
      return { value: c, label: codecLabels[c] || c };
    });
    updatePickerTriggerLabel(codecBtn, codecLabels[prefs.codec] || prefs.codec);

    const hostHdrCodecs = Array.isArray(activeMode.hdrCodecs) ? activeMode.hdrCodecs : [];
    const localHdrOk =
      (prefs.codec === "hevc" && localVideoCaps.hevc.hdr) ||
      (prefs.codec === "av1" && localVideoCaps.av1.hdr);
    const hdrAllowed = hostHdrCodecs.indexOf(prefs.codec) !== -1 && localHdrOk;
    if (!hdrAllowed) {
      prefs.hdr = false;
    }
    const hdrItems = [{ value: "false", label: "Off" }];
    if (hdrAllowed) {
      hdrItems.push({ value: "true", label: "HDR10 (10-bit)" });
    }
    settingsChoices.hdrOptions = hdrItems;
    updatePickerTriggerLabel(hdrBtn, prefs.hdr ? "HDR10 (10-bit)" : "Off");

    const bitrates =
      caps && Array.isArray(caps.bitratesKbps) && caps.bitratesKbps.length > 0
        ? caps.bitratesKbps
        : [15000, 20000, 30000, 50000, 60000, 80000, 100000, 120000];
    if (bitrates.indexOf(Number(prefs.bitrateKbps)) === -1) {
      prefs.bitrateKbps = bitrates[Math.min(bitrates.length - 1, 3)];
    }
    settingsChoices.bitrates = bitrates.map(function (b) {
      return { value: String(b), label: String(b / 1000) + " Mbps" };
    });
    updatePickerTriggerLabel(bitrateBtn, String(prefs.bitrateKbps / 1000) + " Mbps");

    updatePickerTriggerLabel(
      videoPathBtn,
      findOptionLabel(PACING_OPTIONS, prefs.videoPacingMode, PACING_OPTIONS[0].label)
    );
    updatePickerTriggerLabel(queueLimitBtn, String(prefs.queueLimitMs || 30) + " ms");
    updatePickerTriggerLabel(hudToggleBtn, prefs.showHud ? "On" : "Off");
    savePrefs();
  }

  function updateHud(stats) {
    if (!stats || hudStats.hidden) return;
    hudFields.path.textContent = stats.transportPath || "-";
    const codecName = stats.codec
      ? stats.codec.replace(/^video\//i, "")
      : prefs.codec.toUpperCase();
    const resText =
      stats.frameWidth && stats.frameHeight
        ? String(stats.frameWidth) + "×" + String(stats.frameHeight)
        : prefs.resolution;
    hudFields.codec.textContent =
      codecName + " " + resText + (prefs.hdr ? " HDR10" : "");
    hudFields.bitrate.textContent =
      stats.bitrateMbps !== null ? stats.bitrateMbps.toFixed(1) + " Mbps" : "-";
    hudFields.rtt.textContent =
      stats.rttMs !== null
        ? stats.rttMs.toFixed(1) +
          " ms" +
          (stats.jitterMs !== null ? " (±" + stats.jitterMs.toFixed(1) + ")" : "")
        : "-";
    hudFields.fps.textContent =
      (stats.decodedFps !== null ? stats.decodedFps.toFixed(1) : "-") +
      " fps / " +
      String(stats.framesDropped !== null ? stats.framesDropped : 0) +
      " drop";
    hudFields.decode.textContent =
      stats.decodeTimeMs !== null ? stats.decodeTimeMs.toFixed(2) + " ms/f" : "-";
    hudFields.playout.textContent =
      (stats.playoutDelayState || "-") +
      (stats.jitterBufferMs !== null ? " (" + stats.jitterBufferMs.toFixed(1) + " ms)" : "");
  }

  async function launchApp(app, launchOptions) {
    if (!activeTransport) return;
    const opts = launchOptions || {};
    activeStreamApp = app;
    const dims = String(prefs.resolution || "1920x1080").split("x");
    const pacingMode = prefs.videoPacingMode || "latency";
    const streamConfig = {
      width: Number(dims[0]) || 1920,
      height: Number(dims[1]) || 1080,
      fps: Number(prefs.fps) || 60,
      codec: prefs.codec || "hevc",
      hdr: Boolean(prefs.hdr),
      bitrateKbps: Number(prefs.bitrateKbps) || 30000,
      videoPacingMode: pacingMode,
      videoPath:
        pacingMode === "smoothness"
          ? "smooth"
          : pacingMode === "balanced"
            ? "queue"
            : "webrtc",
      queueLimitMs: Number(prefs.queueLimitMs) || 30,
      resume: Boolean(opts.resume || app.running),
      forceLaunch: Boolean(opts.forceLaunch),
    };

    launchingAppEl.textContent = app.title;
    launchingStatusEl.textContent = app.running
      ? "Resuming " + app.title + "…"
      : "Starting WebRTC session…";
    setView("launching");

    try {
      await activeTransport.startSession(app, streamConfig, {
        onStatus: function (state, detail) {
          launchingStatusEl.textContent = detail || state;
          connectionWebRtcState.textContent = state;
          if (state === "streaming" && currentView === "launching") {
            setView("streaming");
          }
        },
        onConnectionState: function (state) {
          connectionWebRtcState.textContent = state;
          if (state === "connected" && currentView === "launching") {
            setView("streaming");
          } else if (state === "failed") {
            showToast("Stream disconnected", "WebRTC peer connection failed.", true);
            stopStream(false);
          }
        },
        onRemoteStream: function (stream) {
          videoEl.srcObject = stream;
          videoEl.muted = false;
          const playPromise = videoEl.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(function () {
              playbackPrompt.hidden = false;
            });
          }
          if (currentView === "launching") {
            setView("streaming");
          }
        },
        onStats: updateHud,
        onToolboxChord: function () {
          if (picker.isOpen()) {
            picker.close();
          } else if (toolbox.isOpen()) {
            toolbox.close();
          } else {
            openToolbox();
          }
        },
        onGamepadActivity: function () {
          remoteGuard.markGamepadActivity();
        },
        onControllerChange: function (names) {
          inputControllerName.textContent =
            names && names.length > 0 ? names.join(", ") : "Not connected";
        },
        onStickMouseChange: function (enabled) {
          stickMouseActive = Boolean(enabled);
          stickMouseBadge.hidden = !isStreaming || !stickMouseActive;
          toolbox.updateState({ stickMouse: stickMouseActive });
        },
        isInputSuspended: function () {
          return !isStreaming || isOverlayOpen();
        },
        onError: function (err) {
          showToast("Stream error", (err && err.message) || String(err), true);
          stopStream(false);
        },
      });
    } catch (err) {
      if (err && err.isSessionConflict) {
        setView("apps");
        openConflictModal(app, err);
        return;
      }
      const msg = (err && err.message) || String(err);
      showToast("Launch failed", msg, true);
      setView("apps");
    }
  }

  async function stopStream(quitHost) {
    if (!activeTransport) {
      setView("apps");
      return;
    }
    try {
      if (quitHost) {
        await activeTransport.stopHostApp();
        showToast("Host app closed", "Session terminated cleanly.", false);
      } else {
        await activeTransport.stopSession();
      }
    } catch (err) {
      showToast("Stop error", (err && err.message) || String(err), true);
    }
    videoEl.srcObject = null;
    activeStreamApp = null;
    try {
      const refreshed = await activeTransport.getApps();
      activeApps = refreshed.apps || activeApps;
    } catch (_err) {}
    setView("apps");
  }

  // Wire navigation & Settings controller-native picker triggers
  topBackButton.addEventListener("click", function () {
    if (currentView === "settings") {
      setView(activeTransport ? "apps" : "hosts");
    } else if (currentView === "apps") {
      setView("hosts");
    }
  });

  settingsButton.addEventListener("click", function () {
    if (currentView === "settings") {
      setView(activeTransport ? "apps" : "hosts");
    } else {
      setView("settings");
    }
  });

  const catButtons = Array.prototype.slice.call(
    document.querySelectorAll(".settings-category")
  );
  const panels = Array.prototype.slice.call(
    document.querySelectorAll("[data-settings-panel]")
  );
  catButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      const cat = btn.getAttribute("data-category");
      catButtons.forEach(function (b) {
        b.classList.toggle("is-selected", b === btn);
      });
      panels.forEach(function (p) {
        p.hidden = p.getAttribute("data-settings-panel") !== cat;
      });
    });
  });

  resolutionBtn.addEventListener("click", function () {
    picker.open({
      title: "Resolution",
      triggerEl: resolutionBtn,
      value: prefs.resolution,
      options: settingsChoices.resolutions,
      onSelect: function (val) {
        prefs.resolution = String(val);
        syncSettingsUi();
      },
    });
  });

  fpsBtn.addEventListener("click", function () {
    picker.open({
      title: "Frame rate",
      triggerEl: fpsBtn,
      value: String(prefs.fps),
      options: settingsChoices.frameRates,
      onSelect: function (val) {
        prefs.fps = Number(val) || 60;
        syncSettingsUi();
      },
    });
  });

  codecBtn.addEventListener("click", function () {
    picker.open({
      title: "Codec",
      triggerEl: codecBtn,
      value: prefs.codec,
      options: settingsChoices.codecs,
      onSelect: function (val) {
        prefs.codec = String(val);
        syncSettingsUi();
      },
    });
  });

  hdrBtn.addEventListener("click", function () {
    picker.open({
      title: "HDR",
      triggerEl: hdrBtn,
      value: String(Boolean(prefs.hdr)),
      options: settingsChoices.hdrOptions,
      onSelect: function (val) {
        prefs.hdr = val === "true";
        syncSettingsUi();
      },
    });
  });

  bitrateBtn.addEventListener("click", function () {
    picker.open({
      title: "Bitrate",
      triggerEl: bitrateBtn,
      value: String(prefs.bitrateKbps),
      options: settingsChoices.bitrates,
      onSelect: function (val) {
        prefs.bitrateKbps = Number(val) || 30000;
        syncSettingsUi();
      },
    });
  });

  videoPathBtn.addEventListener("click", function () {
    picker.open({
      title: "Video pacing mode",
      triggerEl: videoPathBtn,
      value: prefs.videoPacingMode || "latency",
      options: PACING_OPTIONS,
      onSelect: function (val) {
        prefs.videoPacingMode = String(val);
        syncSettingsUi();
      },
    });
  });

  queueLimitBtn.addEventListener("click", function () {
    picker.open({
      title: "Max frame age (balanced)",
      triggerEl: queueLimitBtn,
      value: String(prefs.queueLimitMs || 30),
      options: QUEUE_LIMIT_OPTIONS,
      onSelect: function (val) {
        prefs.queueLimitMs = Number(val) || 30;
        syncSettingsUi();
      },
    });
  });

  hudToggleBtn.addEventListener("click", function () {
    picker.open({
      title: "1 Hz Telemetry HUD",
      triggerEl: hudToggleBtn,
      value: String(Boolean(prefs.showHud)),
      options: HUD_OPTIONS,
      onSelect: function (val) {
        prefs.showHud = val === "true";
        syncSettingsUi();
      },
    });
  });

  if (openRemapperSettingsBtn) {
    openRemapperSettingsBtn.addEventListener("click", function () {
      remapperModal.open();
    });
  }

  hostBackendBtn.addEventListener("click", function () {
    picker.open({
      title: "Host Backend",
      triggerEl: hostBackendBtn,
      value: hostEditorBackend,
      options: HOST_BACKEND_OPTIONS,
      onSelect: function (val) {
        hostEditorBackend = String(val);
        updateHostModalVisibility();
      },
    });
  });
  hostSaveButton.addEventListener("click", saveHostFromModal);
  hostCancelButton.addEventListener("click", closeHostEditor);

  conflictCancelBtn.addEventListener("click", closeConflictModal);
  conflictForceBtn.addEventListener("click", forceQuitAndRetryLaunch);

  pairCancelButton.addEventListener("click", function () {
    pairModal.hidden = true;
    if (activeTransport) activeTransport.disconnect();
  });

  playbackPrompt.addEventListener("click", function () {
    playbackPrompt.hidden = true;
    videoEl.play().catch(function () {});
  });

  // Global Back / Return (Tizen KeyCode 10009 / Escape) handler
  window.addEventListener("keydown", function (ev) {
    if (!isTizenBackEvent(ev)) {
      return;
    }
    ev.preventDefault();
    handleBackAction();
  });

  // Boot
  hostStore.load();
  probeLocalVideoCapabilities().then(function (caps) {
    localVideoCaps = caps;
    logLine("Local WebRTC video capabilities: " + JSON.stringify(caps));
    syncSettingsUi();
  });
  setView("hosts");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", createApp);
} else {
  createApp();
}
