/**
 * Secondary Transport Adapter: WebSocket Port 8000
 *
 * Auto-detects and supports both legacy/companion WS backends:
 *  - Gateway v1 (`tsoas/moonlight-webrtc-tizen` in front of stock Vibepollo/Sunshine)
 *    - JSON version: 1, no TV PIN auth, 60 fps fixed, H.264/HEVC, 10–50 Mbps
 *  - Direct WebRTC v2 (`OpenstreamCo/Sunshine-Web-RTC`)
 *    - JSON version: 2, HMAC-SHA256 `auth-required` + 4-digit client PIN pairing,
 *      up to 120 fps, AV1/HEVC/H.264, `playoutDelayMaxMs`, `network` pacing, `request-keyframe`
 */

import {
  applyVideoBitrateFloor,
  createPeerConnectionInstance,
  createStatsMonitor,
  declinePlayoutDelay,
  enforceHevcMainTier,
  hasPlayoutDelayExtension,
  minimizeReceiverDelay,
  separateAudioSync,
} from "../webrtc/index.js";
import { createGamepadEngine } from "../input/index.js";

const CONNECT_TIMEOUT_MS = 8000;

function randomPin() {
  let pin = "";
  for (let i = 0; i < 4; i += 1) {
    pin += String(Math.floor(Math.random() * 10));
  }
  return pin;
}

export function createWsGatewayTransport(hostProfile, options) {
  const opts = options || {};
  const isTizenWebView = Boolean(
    opts.isTizenWebView !== undefined ? opts.isTizenWebView : opts.isTvWebView
  );
  const clientName =
    typeof opts.clientName === "string" && opts.clientName.trim()
      ? opts.clientName.trim()
      : "VoidLink-Tizen";
  const log = typeof opts.log === "function" ? opts.log : function () {};
  const profileStore = opts.profileStore || null;
  const onCredentialsUpdated =
    typeof opts.onCredentialsUpdated === "function" ? opts.onCredentialsUpdated : function () {};
  const onPairingPin =
    typeof opts.onPairingPin === "function" ? opts.onPairingPin : function () {};

  const wsUrl =
    "ws://" + String(hostProfile.host) + ":" + String(hostProfile.port || 8000);

  let socket = null;
  let protocolVersion = 0; // 1 (tsoas) or 2 (OpenstreamCo)
  let capabilities = null;
  let gatewayName = hostProfile.name || "WS Gateway";
  let runningAppId = null;
  let currentSessionId = 0;
  let peerConnection = null;
  let controlChannel = null;
  let gamepadChannel = null;
  let gamepadEngine = null;
  let statsMonitor = null;
  let remoteStream = null;
  let activeCallbacks = null;
  let pendingCandidates = [];
  let pendingVideoPath = "webrtc";
  let pendingVideoConfig = { width: 1920, height: 1080, bitrateKbps: 20000 };
  let playoutDelayActive = false;

  let pendingAppsResolver = null;
  const artworkWaiters = new Map();
  let connectResolver = null;
  let connectRejecter = null;
  let connectTimer = null;
  let gotStatus = false;
  let gotCaps = false;
  let cachedApps = [];

  function sendWs(payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      return false;
    }
    const msg = Object.assign({ version: protocolVersion || 2 }, payload);
    socket.send(JSON.stringify(msg));
    return true;
  }

  function finishConnectIfReady() {
    if (!connectResolver || !gotStatus || !gotCaps) {
      return;
    }
    if (connectTimer !== null) {
      window.clearTimeout(connectTimer);
      connectTimer = null;
    }
    const resolve = connectResolver;
    connectResolver = null;
    connectRejecter = null;
    resolve({
      backend: "ws-gateway",
      protocolVersion: protocolVersion,
      protocolLabel:
        protocolVersion === 1 ? "Gateway v1 (tsoas)" : "Direct WebRTC v2 (WS 8000)",
      hostName: gatewayName,
      capabilities: capabilities,
      apps: cachedApps,
      runningAppId: runningAppId,
    });
  }

  function normalizeCapabilities(msg) {
    const modes = Array.isArray(msg.videoModes) ? msg.videoModes : [];
    return {
      backend: "ws-gateway",
      protocolVersion: protocolVersion,
      enabled: true,
      availability: { state: "ready" },
      hdrPolicy: "automatic",
      hdrPolicyAllows: true,
      videoModes: modes.map(function (m) {
        const codecs = Array.isArray(m.codecs) ? m.codecs : ["h264", "hevc"];
        const hdrCodecs = Array.isArray(m.hdrCodecs)
          ? m.hdrCodecs
          : m.hdrSupported
            ? ["hevc"]
            : [];
        const frameRates = Array.isArray(m.frameRates) ? m.frameRates : [m.fps || 60];
        return {
          width: m.width,
          height: m.height,
          fps: m.fps || 60,
          frameRates: protocolVersion === 1 ? [60] : frameRates,
          codecs: protocolVersion === 1 ? codecs.filter(function (c) { return c !== "av1"; }) : codecs,
          hdrCodecs: protocolVersion === 1 ? hdrCodecs.filter(function (c) { return c !== "av1"; }) : hdrCodecs,
          defaultCodec: isTizenWebView ? "h264" : m.defaultCodec || "hevc",
          defaultBitrateKbps: m.defaultBitrateKbps || 20000,
          hdrSupported: Boolean(m.hdrSupported && hdrCodecs.length > 0),
        };
      }),
      bitratesKbps: Array.isArray(msg.bitratesKbps)
        ? msg.bitratesKbps
        : protocolVersion === 1
          ? [10000, 12000, 15000, 20000, 25000, 30000, 40000, 50000]
          : [10000, 12000, 15000, 20000, 25000, 30000, 40000, 50000, 60000, 80000, 100000],
      supportsLiveBitrate: false,
      supportsIdrResync: protocolVersion >= 2,
      supportsVirtualDisplay: true,
    };
  }

  function closePeer() {
    currentSessionId = 0;
    pendingCandidates = [];
    playoutDelayActive = false;
    if (gamepadEngine) {
      gamepadEngine.stop();
      gamepadEngine = null;
    }
    if (statsMonitor) {
      statsMonitor.stop();
      statsMonitor = null;
    }
    if (controlChannel) {
      try { controlChannel.close(); } catch (_err) {}
      controlChannel = null;
    }
    if (gamepadChannel) {
      try { gamepadChannel.close(); } catch (_err) {}
      gamepadChannel = null;
    }
    if (peerConnection) {
      try { peerConnection.close(); } catch (_err) {}
      peerConnection = null;
    }
    if (remoteStream) {
      remoteStream.getTracks().forEach(function (t) {
        try { t.stop(); } catch (_err) {}
      });
      remoteStream = null;
    }
  }

  async function handleOffer(msg) {
    const cb = activeCallbacks || {};
    closePeer();
    currentSessionId = Number(msg.sessionId) || 0;
    remoteStream = new MediaStream();
    const pc = createPeerConnectionInstance({});
    peerConnection = pc;

    pc.ontrack = function (event) {
      if (event.track.kind === "video") {
        minimizeReceiverDelay(event.receiver, pendingVideoPath === "smooth" ? 30 : 0);
      } else if (event.track.kind === "audio") {
        minimizeReceiverDelay(event.receiver, 20);
      }
      remoteStream.addTrack(event.track);
      if (typeof cb.onRemoteStream === "function") {
        cb.onRemoteStream(remoteStream);
      }
    };

    pc.ondatachannel = function (event) {
      const ch = event.channel;
      if (ch.label === "control") {
        controlChannel = ch;
        ch.onopen = function () {
          if (gamepadEngine) gamepadEngine.reannounceAll();
        };
        ch.onmessage = function (ev) {
          if (typeof ev.data !== "string") return;
          try {
            const parsed = JSON.parse(ev.data);
            if (gamepadEngine) gamepadEngine.handleHostFeedback(parsed);
          } catch (_err) {}
        };
      } else if (ch.label === "gamepad") {
        gamepadChannel = ch;
      }
    };

    pc.onicecandidate = function (event) {
      if (!event.candidate || !currentSessionId) return;
      sendWs({
        type: "candidate",
        sessionId: currentSessionId,
        candidate: event.candidate.candidate,
        mid: event.candidate.sdpMid || "",
      });
    };

    pc.onconnectionstatechange = function () {
      if (typeof cb.onConnectionState === "function") {
        cb.onConnectionState(pc.connectionState);
      }
    };

    let offerSdp = separateAudioSync(enforceHevcMainTier(msg.sdp || ""));
    if (pendingVideoPath === "smooth") {
      offerSdp = declinePlayoutDelay(offerSdp);
    }
    offerSdp = applyVideoBitrateFloor(offerSdp, pendingVideoConfig.bitrateKbps, {
      width: pendingVideoConfig.width,
      height: pendingVideoConfig.height,
    });
    playoutDelayActive = hasPlayoutDelayExtension(offerSdp);

    await pc.setRemoteDescription({ type: "offer", sdp: offerSdp });
    const answer = await pc.createAnswer();
    const tunedAnswerSdp = applyVideoBitrateFloor(answer.sdp || "", pendingVideoConfig.bitrateKbps, {
      width: pendingVideoConfig.width,
      height: pendingVideoConfig.height,
    });
    await pc.setLocalDescription({ type: answer.type, sdp: tunedAnswerSdp });
    sendWs({
      type: "answer",
      sessionId: currentSessionId,
      sdp: tunedAnswerSdp,
    });

    const buffered = pendingCandidates.splice(0);
    for (let i = 0; i < buffered.length; i += 1) {
      pc.addIceCandidate(buffered[i]).catch(function () {});
    }

    gamepadEngine = createGamepadEngine({
      mode: "ws-gateway",
      profileStore: profileStore,
      getControlChannel: function () { return controlChannel; },
      getGamepadChannel: function () { return gamepadChannel; },
      isSuspended: cb.isInputSuspended,
      onToolboxChord: cb.onToolboxChord,
      onActivity: cb.onGamepadActivity,
      onControllerChange: cb.onControllerChange,
    });
    gamepadEngine.start();

    statsMonitor = createStatsMonitor(pc, {
      intervalMs: 1000,
      onStats: function (snapshot) {
        if (typeof cb.onStats === "function") {
          cb.onStats(
            Object.assign({}, snapshot, {
              transportPath: protocolVersion === 1 ? "Gateway v1" : "Direct WebRTC v2",
              playoutDelayState: playoutDelayActive ? "0 ms ext" : "receiver hint",
            })
          );
        }
      },
    });
    statsMonitor.start();
  }

  function handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (_err) {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    // Auto-detect Gateway v1 vs Direct v2 on the first server frame.
    if (protocolVersion === 0 && (msg.version === 1 || msg.version === 2)) {
      protocolVersion = msg.version;
      log("WS 8000 detected protocol version " + String(protocolVersion));
    }

    if (msg.type === "auth-required") {
      protocolVersion = 2;
      const auth = typeof window !== "undefined" ? window.GatewayAuth : null;
      if (
        auth &&
        hostProfile.clientId &&
        hostProfile.clientSecret &&
        auth.isValidCredentials(hostProfile.clientId, hostProfile.clientSecret)
      ) {
        sendWs({
          type: "authenticate",
          clientId: hostProfile.clientId,
          proof: auth.authenticationProof(hostProfile.clientSecret, msg.nonce),
        });
      } else {
        const pin = randomPin();
        onPairingPin(pin);
        sendWs({
          type: "request-pairing",
          pin: pin,
          clientName: clientName,
        });
      }
      return;
    }

    if (msg.type === "paired") {
      hostProfile.clientId = msg.clientId;
      hostProfile.clientSecret = msg.clientSecret;
      onCredentialsUpdated(msg.clientId, msg.clientSecret);
      onPairingPin(null);
      return;
    }

    if (msg.type === "gateway-status") {
      gatewayName = msg.gatewayName || gatewayName;
      runningAppId = msg.runningAppId ? String(msg.runningAppId) : null;
      gotStatus = true;
      sendWs({ type: "get-apps" });
      finishConnectIfReady();
      return;
    }

    if (msg.type === "capabilities") {
      capabilities = normalizeCapabilities(msg);
      gotCaps = true;
      finishConnectIfReady();
      return;
    }

    if (msg.type === "apps") {
      cachedApps = (Array.isArray(msg.apps) ? msg.apps : []).map(function (a, idx) {
        return {
          id: String(a.id),
          uuid: "",
          index: idx,
          title: String(a.title || "App " + String(a.id)),
          running: Boolean(a.running),
          artworkAvailable: Boolean(a.artworkAvailable),
        };
      });
      if (pendingAppsResolver) {
        const res = pendingAppsResolver;
        pendingAppsResolver = null;
        res({ apps: cachedApps, runningAppId: runningAppId });
      }
      return;
    }

    if (msg.type === "app-artwork") {
      const waiter = artworkWaiters.get(String(msg.appId));
      if (waiter) {
        artworkWaiters.delete(String(msg.appId));
        if (msg.available && msg.mimeType && msg.data) {
          waiter("data:" + msg.mimeType + ";base64," + msg.data);
        } else {
          waiter(null);
        }
      }
      return;
    }

    if (msg.type === "offer") {
      handleOffer(msg).catch(function (err) {
        if (activeCallbacks && typeof activeCallbacks.onError === "function") {
          activeCallbacks.onError(err);
        }
      });
      return;
    }

    if (msg.type === "candidate" && msg.sessionId === currentSessionId) {
      const init = { candidate: msg.candidate, sdpMid: msg.mid || null };
      if (peerConnection && peerConnection.remoteDescription) {
        peerConnection.addIceCandidate(init).catch(function () {});
      } else {
        pendingCandidates.push(init);
      }
      return;
    }

    if (msg.type === "session-status") {
      if (activeCallbacks && typeof activeCallbacks.onStatus === "function") {
        activeCallbacks.onStatus(msg.state, msg.message || msg.state);
      }
      return;
    }

    if (msg.type === "error") {
      const err = new Error(msg.message || msg.code || "WS Gateway error");
      if (connectRejecter) {
        const rej = connectRejecter;
        connectResolver = null;
        connectRejecter = null;
        rej(err);
      } else if (activeCallbacks && typeof activeCallbacks.onError === "function") {
        activeCallbacks.onError(err);
      }
    }
  }

  function connect() {
    return new Promise(function (resolve, reject) {
      if (socket) {
        try { socket.close(); } catch (_err) {}
        socket = null;
      }
      protocolVersion = 0;
      gotStatus = false;
      gotCaps = false;
      connectResolver = resolve;
      connectRejecter = reject;

      connectTimer = window.setTimeout(function () {
        if (connectRejecter) {
          const rej = connectRejecter;
          connectResolver = null;
          connectRejecter = null;
          rej(new Error("Timed out connecting to WS Gateway at " + wsUrl));
        }
      }, CONNECT_TIMEOUT_MS);

      const ws = new WebSocket(wsUrl);
      socket = ws;
      ws.onmessage = function (ev) {
        if (typeof ev.data === "string") {
          handleMessage(ev.data);
        }
      };
      ws.onerror = function () {
        if (connectRejecter) {
          const rej = connectRejecter;
          connectResolver = null;
          connectRejecter = null;
          rej(new Error("Could not connect to WS Gateway at " + wsUrl));
        }
      };
      ws.onclose = function () {
        if (connectRejecter) {
          const rej = connectRejecter;
          connectResolver = null;
          connectRejecter = null;
          rej(new Error("WS Gateway closed connection."));
        }
      };
    });
  }

  function getApps() {
    return new Promise(function (resolve) {
      pendingAppsResolver = resolve;
      if (!sendWs({ type: "get-apps" })) {
        pendingAppsResolver = null;
        resolve({ apps: cachedApps, runningAppId: runningAppId });
      }
    });
  }

  function fetchAppCover(app) {
    return new Promise(function (resolve) {
      if (!app || !app.id || !socket || socket.readyState !== WebSocket.OPEN) {
        resolve(null);
        return;
      }
      artworkWaiters.set(String(app.id), resolve);
      sendWs({ type: "get-app-artwork", appId: String(app.id) });
      window.setTimeout(function () {
        if (artworkWaiters.has(String(app.id))) {
          artworkWaiters.delete(String(app.id));
          resolve(null);
        }
      }, 4000);
    });
  }

  async function startSession(app, streamConfig, callbacks) {
    activeCallbacks = callbacks || {};
    pendingVideoPath = streamConfig.videoPath || "webrtc";
    const isV1 = protocolVersion === 1;

    // Clamp parameters cleanly for Gateway v1 (tsoas) strict validator.
    const fps = isV1 ? 60 : Number(streamConfig.fps) || 60;
    const defaultCodec = isTizenWebView ? "h264" : "hevc";
    const codec =
      isV1 && streamConfig.codec === "av1" ? defaultCodec : streamConfig.codec || defaultCodec;
    const bitrateKbps = isV1
      ? Math.min(50000, Number(streamConfig.bitrateKbps) || 20000)
      : Math.min(100000, Number(streamConfig.bitrateKbps) || 20000);

    const video = {
      width: Number(streamConfig.width) || 1920,
      height: Number(streamConfig.height) || 1080,
      fps: fps,
      codec: codec,
      bitrateKbps: bitrateKbps,
      hdr: Boolean(streamConfig.hdr && codec !== "h264" && Number(streamConfig.width) >= 1920),
    };
    pendingVideoConfig = {
      width: video.width,
      height: video.height,
      bitrateKbps: video.bitrateKbps,
    };
    if (!isV1 && streamConfig.videoPath === "queue") {
      video.playoutDelayMaxMs = Math.min(500, Math.max(10, Number(streamConfig.queueLimitMs) || 30));
    }

    const req = {
      type: runningAppId && runningAppId !== String(app.id) ? "switch-session" : "start-session",
      appId: String(app.id),
      video: video,
      audio: { channels: 2 },
    };
    if (!isV1) {
      req.network = { type: "unknown", linkKbps: 0 };
    }
    if (!sendWs(req)) {
      throw new Error("WS Gateway is not connected.");
    }
  }

  function requestKeyframe() {
    // Gateway v1 rejects unknown messages on "control"; only send on Direct v2.
    if (protocolVersion < 2 || !controlChannel || controlChannel.readyState !== "open") {
      return false;
    }
    try {
      controlChannel.send(
        JSON.stringify({ v: 1, type: "request-keyframe", reason: "user-request" })
      );
      return true;
    } catch (_err) {
      return false;
    }
  }

  async function stopSession() {
    sendWs({ type: "stop-session" });
    closePeer();
  }

  async function stopHostApp() {
    sendWs({ type: "stop-host-session" });
    closePeer();
  }

  async function disconnect() {
    closePeer();
    if (socket) {
      try { socket.close(); } catch (_err) {}
      socket = null;
    }
  }

  return {
    backend: "ws-gateway",
    connect: connect,
    getApps: getApps,
    fetchAppCover: fetchAppCover,
    startSession: startSession,
    requestKeyframe: requestKeyframe,
    stopSession: stopSession,
    stopHostApp: stopHostApp,
    disconnect: disconnect,
    getGamepadEngine: function () { return gamepadEngine; },
  };
}
