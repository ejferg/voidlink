/**
 * Primary Transport Adapter: Native Nonary/Vibepollo WebRTC (:47990 / LAN Bridge :47991 / Vite Proxy)
 *
 * Implements Vibepollo's native REST + libwebrtc streaming API:
 *  - Scoped API Token authentication (`Authorization: Bearer <token>`)
 *  - Automatic `GET /api/csrf-token` caching + `X-CSRF-Token` attachment on POST/DELETE
 *  - `GET /api/webrtc/capabilities`, `GET /api/apps`, `GET /api/session/status`
 *  - Authenticated cover art fetching (`GET /api/apps/:uuid/cover` -> Blob -> ObjectURL + IndexedDB cache)
 *  - Client-initiated SDP Offer (`POST /api/webrtc/sessions` -> `/offer` -> `/answer` + `/ice` polling)
 *  - Single `"input"` RTCDataChannel (Limelight gamepad bitmask, rumble feedback, mouse/keyboard, `latency_resync`)
 *  - Clean disconnect (`DELETE /api/webrtc/sessions/:id`) vs. Quit Host App (`POST /api/apps/close`)
 */

import {
  createPeerConnectionInstance,
  createStatsMonitor,
  declinePlayoutDelay,
  enforceHevcMainTier,
  hasPlayoutDelayExtension,
  minimizeReceiverDelay,
  selectPreferredVideoCodecs,
  separateAudioSync,
} from "../webrtc/index.js";
import { createGamepadEngine } from "../input/index.js";
import { createCoverCache } from "./cover-cache.js";

const ANSWER_POLL_INTERVAL_MS = 250;
const ANSWER_TIMEOUT_MS = 30000;
const ICE_POLL_INTERVAL_MS = 250;
const ICE_FLUSH_DELAY_MS = 60;

const DEFAULT_VIDEO_MODES = [
  { width: 1280, height: 720, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 12000, hdrSupported: false },
  { width: 1920, height: 1080, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 20000, hdrSupported: true },
  { width: 2560, height: 1440, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 35000, hdrSupported: true },
  { width: 3840, height: 2160, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 60000, hdrSupported: true },
];

const SELECTABLE_BITRATES = [
  10000, 12000, 15000, 20000, 25000, 30000, 40000, 50000, 60000, 80000, 100000, 120000,
];

function delay(ms) {
  return new Promise(function (resolve) {
    window.setTimeout(resolve, ms);
  });
}

function normalizeBaseUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

function isNetworkOrTlsFailure(err) {
  const msg = String((err && err.message) || err || "");
  return (
    err instanceof TypeError ||
    msg.indexOf("Failed to fetch") !== -1 ||
    msg.indexOf("NetworkError") !== -1 ||
    msg.indexOf("Load failed") !== -1
  );
}

export function createVibepolloNativeTransport(hostProfile, options) {
  const opts = options || {};
  const log = typeof opts.log === "function" ? opts.log : function () {};
  const baseUrl = normalizeBaseUrl(hostProfile.baseUrl);
  const apiToken = String(hostProfile.apiToken || "").trim();
  const clientUuid = String(hostProfile.clientUuid || "").trim();
  const coverCache = opts.coverCache || createCoverCache();

  let csrfToken = "";
  let sessionId = "";
  let peerConnection = null;
  let inputChannel = null;
  let gamepadEngine = null;
  let statsMonitor = null;
  let remoteStream = null;
  let localCandidateQueue = [];
  let localCandidateTimer = null;
  let remoteCandidateTimer = null;
  let remoteCandidateIndex = 0;
  let pendingRemoteCandidates = [];
  let sessionGeneration = 0;
  let receiverHintTimer = null;
  let playoutDelayActive = false;

  function authHeaders(extra) {
    const headers = Object.assign({}, extra || {});
    if (apiToken) {
      headers["Authorization"] = "Bearer " + apiToken;
    }
    return headers;
  }

  async function ensureCsrfToken(forceRefresh) {
    if (csrfToken && !forceRefresh) {
      return csrfToken;
    }
    try {
      const resp = await fetch(baseUrl + "/api/csrf-token", {
        method: "GET",
        headers: authHeaders({ Accept: "application/json" }),
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data && typeof data.csrf_token === "string") {
          csrfToken = data.csrf_token;
        }
      }
    } catch (_err) {
      // Continue; LAN bridge / dev proxy strips Origin so CSRF may not be needed.
    }
    return csrfToken;
  }

  async function apiRequest(method, path, body, allowCsrfRetry) {
    const isMutating =
      method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
    const headers = authHeaders({ Accept: "application/json" });
    if (body !== undefined && body !== null) {
      headers["Content-Type"] = "application/json";
    }
    if (isMutating) {
      const token = await ensureCsrfToken(false);
      if (token) {
        headers["X-CSRF-Token"] = token;
      }
    }

    let response;
    try {
      response = await fetch(baseUrl + path, {
        method: method,
        headers: headers,
        body: body !== undefined && body !== null ? JSON.stringify(body) : undefined,
      });
    } catch (err) {
      if (isNetworkOrTlsFailure(err)) {
        throw new Error(
          "Cannot reach Vibepollo at " +
            baseUrl +
            ". If using a self-signed HTTPS cert on Tizen/Chrome, connect via the LAN Bridge (http://<pc-ip>:47991), Vite dev proxy (/vibepollo-api), or a trusted Tailscale HTTPS cert."
        );
      }
      throw err;
    }

    const text = await response.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (_err) {
        payload = { raw: text };
      }
    }

    // Retry once if the CSRF token expired or rotated.
    if (
      isMutating &&
      allowCsrfRetry !== false &&
      response.status === 400 &&
      payload &&
      typeof payload.error === "string" &&
      payload.error.toLowerCase().indexOf("csrf") !== -1
    ) {
      await ensureCsrfToken(true);
      return apiRequest(method, path, body, false);
    }

    if (!response.ok) {
      const detail =
        (payload && (payload.error || payload.message)) ||
        "HTTP " + String(response.status);
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          "Vibepollo auth failed (" +
            String(response.status) +
            "): " +
            detail +
            ". Check your Bearer API Token and scopes."
        );
      }
      throw new Error(detail);
    }

    return payload;
  }

  function normalizeCapabilities(rawCaps) {
    const caps = rawCaps || {};
    const codecsMap = caps.codecs || {};
    const supportedCodecs = [];
    const hdrCodecs = [];

    if (!codecsMap.h264 || codecsMap.h264.supported !== false) {
      supportedCodecs.push("h264");
    }
    if (codecsMap.hevc && codecsMap.hevc.supported) {
      supportedCodecs.push("hevc");
      if (codecsMap.hevc.hdr && caps.hdr_policy_allows !== false) {
        hdrCodecs.push("hevc");
      }
    }
    if (codecsMap.av1 && codecsMap.av1.supported) {
      supportedCodecs.push("av1");
      if (codecsMap.av1.hdr && caps.hdr_policy_allows !== false) {
        hdrCodecs.push("av1");
      }
    }
    if (supportedCodecs.length === 0) {
      supportedCodecs.push("h264");
    }

    const limits = caps.limits || {};
    const maxBitrate =
      typeof limits.max_bitrate_kbps === "number" && limits.max_bitrate_kbps > 0
        ? limits.max_bitrate_kbps
        : 120000;
    const maxFps =
      typeof limits.max_fps === "number" && limits.max_fps > 0 ? limits.max_fps : 120;

    const videoModes = DEFAULT_VIDEO_MODES.map(function (mode) {
      const rates = mode.frameRates.filter(function (r) {
        return r <= maxFps;
      });
      const modeCodecs =
        mode.width >= 3840
          ? supportedCodecs.filter(function (c) { return c !== "h264"; })
          : supportedCodecs.slice();
      const effectiveCodecs = modeCodecs.length > 0 ? modeCodecs : supportedCodecs.slice();
      return {
        width: mode.width,
        height: mode.height,
        fps: 60,
        frameRates: rates.length > 0 ? rates : [60],
        codecs: effectiveCodecs,
        hdrCodecs: mode.hdrSupported ? hdrCodecs.slice() : [],
        defaultCodec: effectiveCodecs.indexOf("hevc") !== -1 ? "hevc" : effectiveCodecs[0],
        defaultBitrateKbps: Math.min(mode.defaultBitrateKbps, maxBitrate),
        hdrSupported: mode.hdrSupported && hdrCodecs.length > 0,
      };
    });

    const bitratesKbps = SELECTABLE_BITRATES.filter(function (b) {
      return b <= maxBitrate;
    });

    return {
      backend: "vibepollo-native",
      enabled: caps.enabled !== false,
      availability: caps.availability || { state: "ready" },
      hdrPolicy: caps.hdr_policy || "automatic",
      hdrPolicyAllows: caps.hdr_policy_allows !== false,
      codecs: codecsMap,
      videoModes: videoModes,
      bitratesKbps: bitratesKbps.length > 0 ? bitratesKbps : [10000, 20000, 50000],
      supportsLiveBitrate: false,
      supportsIdrResync: true,
      supportsVirtualDisplay: true,
    };
  }

  function normalizeApps(appsPayload, runningAppId) {
    const rawApps =
      appsPayload && Array.isArray(appsPayload.apps) ? appsPayload.apps : [];
    const runningStr = runningAppId ? String(runningAppId) : "";
    const result = [];
    for (let i = 0; i < rawApps.length; i += 1) {
      const entry = rawApps[i];
      if (!entry || typeof entry !== "object") continue;
      // Skip synthetic remote-input/remote-monitor profiles that require Moonlight pairing.
      if (entry["remote-session"]) continue;
      const numericId =
        entry.id !== undefined && entry.id !== null ? String(entry.id) : String(i + 1);
      const uuid = typeof entry.uuid === "string" ? entry.uuid : "";
      const coverVersion =
        entry["image-version"] ||
        entry["cover-version"] ||
        entry["playnite-icon-version"] ||
        "";
      result.push({
        id: numericId,
        uuid: uuid,
        index: i,
        title: String(entry.name || "App " + numericId),
        running: Boolean(runningStr && runningStr === numericId),
        coverVersion: String(coverVersion || ""),
        artworkAvailable: Boolean(uuid || entry["image-path"]),
      });
    }
    return result;
  }

  async function connect() {
    log("Connecting to Vibepollo Native at " + baseUrl);
    const [rawCaps, appsPayload, sessionStatus] = await Promise.all([
      apiRequest("GET", "/api/webrtc/capabilities"),
      apiRequest("GET", "/api/apps"),
      apiRequest("GET", "/api/session/status").catch(function () { return null; }),
    ]);

    const capabilities = normalizeCapabilities(rawCaps);
    if (!capabilities.enabled) {
      throw new Error(
        (capabilities.availability && capabilities.availability.reason) ||
          "Native WebRTC is disabled on this Vibepollo host."
      );
    }

    const runningAppId =
      sessionStatus && sessionStatus.current_app_id && Number(sessionStatus.current_app_id) > 0
        ? String(sessionStatus.current_app_id)
        : null;

    const apps = normalizeApps(appsPayload, runningAppId);
    return {
      backend: "vibepollo-native",
      protocolLabel: "Vibepollo Native WebRTC",
      hostName: hostProfile.name || "Vibepollo PC",
      capabilities: capabilities,
      apps: apps,
      runningAppId: runningAppId,
    };
  }

  async function getApps() {
    const [appsPayload, sessionStatus] = await Promise.all([
      apiRequest("GET", "/api/apps"),
      apiRequest("GET", "/api/session/status").catch(function () { return null; }),
    ]);
    const runningAppId =
      sessionStatus && sessionStatus.current_app_id && Number(sessionStatus.current_app_id) > 0
        ? String(sessionStatus.current_app_id)
        : null;
    return {
      apps: normalizeApps(appsPayload, runningAppId),
      runningAppId: runningAppId,
    };
  }

  async function fetchAppCover(app) {
    if (!app) return null;
    const keyPart = app.uuid || String(app.id || app.index);
    const cacheKey = hostProfile.id + ":" + keyPart + ":" + String(app.coverVersion || "0");
    const path = app.uuid
      ? "/api/apps/" + encodeURIComponent(app.uuid) + "/cover"
      : "/api/covers/" + encodeURIComponent(String(app.index));
    return coverCache.fetchAuthenticatedCover(cacheKey, baseUrl + path, authHeaders());
  }

  function clearSessionTimers() {
    if (localCandidateTimer !== null) {
      window.clearTimeout(localCandidateTimer);
      localCandidateTimer = null;
    }
    if (remoteCandidateTimer !== null) {
      window.clearTimeout(remoteCandidateTimer);
      remoteCandidateTimer = null;
    }
    if (receiverHintTimer !== null) {
      window.clearInterval(receiverHintTimer);
      receiverHintTimer = null;
    }
  }

  async function teardownLocalPeer(deleteRemote) {
    const activeId = sessionId;
    sessionId = "";
    clearSessionTimers();
    localCandidateQueue = [];
    pendingRemoteCandidates = [];
    remoteCandidateIndex = 0;
    playoutDelayActive = false;

    if (gamepadEngine) {
      gamepadEngine.stop();
      gamepadEngine = null;
    }
    if (statsMonitor) {
      statsMonitor.stop();
      statsMonitor = null;
    }
    if (inputChannel) {
      try {
        inputChannel.close();
      } catch (_err) {
        // Ignored.
      }
      inputChannel = null;
    }
    if (peerConnection) {
      try {
        peerConnection.close();
      } catch (_err) {
        // Ignored.
      }
      peerConnection = null;
    }
    if (remoteStream) {
      remoteStream.getTracks().forEach(function (t) {
        try {
          t.stop();
        } catch (_err) {
          // Ignored.
        }
      });
      remoteStream = null;
    }
    if (deleteRemote && activeId) {
      try {
        await apiRequest("DELETE", "/api/webrtc/sessions/" + encodeURIComponent(activeId));
      } catch (_err) {
        // Host may have already cleaned up the session.
      }
    }
  }

  async function flushLocalCandidates(gen) {
    if (gen !== sessionGeneration || !sessionId || localCandidateQueue.length === 0) {
      return;
    }
    const batch = localCandidateQueue.splice(0);
    const filtered = batch
      .filter(function (c) { return c && c.candidate; })
      .map(function (c) {
        return {
          candidate: c.candidate,
          sdpMid: c.sdpMid || "",
          sdpMLineIndex: typeof c.sdpMLineIndex === "number" ? c.sdpMLineIndex : -1,
        };
      });
    if (filtered.length === 0) return;
    try {
      await apiRequest(
        "POST",
        "/api/webrtc/sessions/" + encodeURIComponent(sessionId) + "/ice",
        { candidates: filtered }
      );
    } catch (_err) {
      // Later ICE batches can still establish connectivity.
    }
  }

  function scheduleRemoteIcePoll(gen) {
    if (gen !== sessionGeneration || !sessionId || remoteCandidateTimer !== null) {
      return;
    }
    remoteCandidateTimer = window.setTimeout(async function () {
      remoteCandidateTimer = null;
      if (gen !== sessionGeneration || !sessionId) return;
      try {
        const res = await apiRequest(
          "GET",
          "/api/webrtc/sessions/" +
            encodeURIComponent(sessionId) +
            "/ice?since=" +
            String(remoteCandidateIndex)
        );
        const list = res && Array.isArray(res.candidates) ? res.candidates : [];
        for (let i = 0; i < list.length; i += 1) {
          const item = list[i];
          if (!item || !item.candidate) continue;
          if (typeof item.index === "number") {
            remoteCandidateIndex = Math.max(remoteCandidateIndex, item.index);
          }
          const iceInit = {
            candidate: item.candidate,
            sdpMid: item.sdpMid !== undefined ? item.sdpMid : null,
            sdpMLineIndex: item.sdpMLineIndex !== undefined ? item.sdpMLineIndex : null,
          };
          if (peerConnection && peerConnection.remoteDescription) {
            peerConnection.addIceCandidate(iceInit).catch(function () {});
          } else {
            pendingRemoteCandidates.push(iceInit);
          }
        }
        if (res && typeof res.next_since === "number") {
          remoteCandidateIndex = Math.max(remoteCandidateIndex, res.next_since);
        }
      } catch (_err) {
        // Keep polling while peer is negotiating.
      }
      if (
        gen === sessionGeneration &&
        peerConnection &&
        peerConnection.iceConnectionState !== "connected" &&
        peerConnection.iceConnectionState !== "completed" &&
        peerConnection.connectionState !== "closed"
      ) {
        scheduleRemoteIcePoll(gen);
      }
    }, ICE_POLL_INTERVAL_MS);
  }

  async function waitForAnswer(activeId, gen) {
    const deadline = Date.now() + ANSWER_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (gen !== sessionGeneration) {
        throw new Error("Session start canceled.");
      }
      const res = await apiRequest(
        "GET",
        "/api/webrtc/sessions/" + encodeURIComponent(activeId) + "/answer"
      );
      if (res && res.answer_ready && res.sdp) {
        return { type: res.type || "answer", sdp: res.sdp };
      }
      if (res && res.error && res.error !== "Answer not ready") {
        throw new Error(res.error);
      }
      await delay(ANSWER_POLL_INTERVAL_MS);
    }
    throw new Error("Timed out waiting for Vibepollo WebRTC SDP answer.");
  }

  async function startSession(app, streamConfig, callbacks) {
    const cb = callbacks || {};
    const onStatus = typeof cb.onStatus === "function" ? cb.onStatus : function () {};
    const gen = ++sessionGeneration;
    await teardownLocalPeer(true);

    onStatus("starting", "Creating Vibepollo WebRTC session…");

    const pacingMode =
      streamConfig.videoPath === "smooth"
        ? "smoothness"
        : streamConfig.videoPath === "queue"
          ? "balanced"
          : "latency";
    const maxFrameAgeMs =
      streamConfig.videoPath === "queue"
        ? Math.min(250, Math.max(5, Number(streamConfig.queueLimitMs) || 30))
        : Math.max(5, Math.min(33, Math.round(1000 / Math.max(30, Number(streamConfig.fps) || 60))));

    const createBody = {
      app_id: Number(app.id) || 0,
      resume: Boolean(app.running),
      width: Number(streamConfig.width) || 1920,
      height: Number(streamConfig.height) || 1080,
      fps: Number(streamConfig.fps) || 60,
      codec: streamConfig.codec || "hevc",
      bitrate_kbps: Number(streamConfig.bitrateKbps) || 20000,
      hdr: Boolean(streamConfig.hdr),
      encoded: true,
      video: true,
      audio: true,
      audio_channels: 2,
      audio_codec: "opus",
      host_audio: false,
      video_pacing_mode: pacingMode,
      video_max_frame_age_ms: maxFrameAgeMs,
    };
    if (clientUuid) {
      createBody.client_uuid = clientUuid;
    }

    const created = await apiRequest("POST", "/api/webrtc/sessions", createBody);
    if (gen !== sessionGeneration) {
      if (created && created.session && created.session.id) {
        apiRequest("DELETE", "/api/webrtc/sessions/" + encodeURIComponent(created.session.id)).catch(function () {});
      }
      return;
    }

    const newSessionId = created && created.session && created.session.id;
    if (!newSessionId) {
      throw new Error("Vibepollo did not return a WebRTC session ID.");
    }
    sessionId = newSessionId;
    const iceServers = Array.isArray(created.ice_servers) ? created.ice_servers : [];

    onStatus("starting-webrtc", "Negotiating WebRTC offer…");

    try {
      remoteStream = new MediaStream();
      const pc = createPeerConnectionInstance({ iceServers: iceServers });
      peerConnection = pc;

      const videoTransceiver = pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });

      if (typeof videoTransceiver.setCodecPreferences === "function") {
        const preferred = selectPreferredVideoCodecs(createBody.codec, createBody.hdr);
        if (preferred.length > 0) {
          try {
            videoTransceiver.setCodecPreferences(preferred);
          } catch (_err) {
            // Let browser default codec preferences proceed.
          }
        }
      }

      // Single Vibepollo "input" DataChannel (ordered, 0 retransmits)
      const ch = pc.createDataChannel("input", {
        ordered: true,
        maxRetransmits: 0,
      });
      inputChannel = ch;
      ch.onopen = function () {
        if (gen !== sessionGeneration) return;
        log("Vibepollo input DataChannel open");
        if (gamepadEngine) {
          gamepadEngine.reannounceAll();
        }
      };
      ch.onmessage = function (event) {
        if (gen !== sessionGeneration || typeof event.data !== "string") return;
        try {
          const msg = JSON.parse(event.data);
          if (msg && msg.type === "gamepad_feedback" && gamepadEngine) {
            gamepadEngine.handleHostFeedback(msg);
          }
        } catch (_err) {
          // Ignore malformed feedback frames.
        }
      };

      const targetReceiverMs = streamConfig.videoPath === "smooth" ? 30 : 0;

      pc.ontrack = function (event) {
        if (gen !== sessionGeneration) return;
        if (event.track.kind === "video") {
          try {
            event.track.contentHint = "motion";
          } catch (_err) {
            // Ignored on browsers without contentHint.
          }
          minimizeReceiverDelay(event.receiver, targetReceiverMs);
        } else if (event.track.kind === "audio") {
          minimizeReceiverDelay(event.receiver, 20);
        }
        remoteStream.getTracks().forEach(function (existing) {
          if (existing.kind === event.track.kind) {
            remoteStream.removeTrack(existing);
          }
        });
        remoteStream.addTrack(event.track);
        if (typeof cb.onRemoteStream === "function") {
          cb.onRemoteStream(remoteStream);
        }
      };

      pc.onconnectionstatechange = function () {
        if (gen !== sessionGeneration) return;
        const st = pc.connectionState;
        if (typeof cb.onConnectionState === "function") {
          cb.onConnectionState(st);
        }
        if (st === "connected") {
          onStatus("streaming", "Streaming");
        } else if (st === "failed" || st === "disconnected") {
          log("Vibepollo peer connection state: " + st);
        }
      };

      pc.onicecandidate = function (event) {
        if (gen !== sessionGeneration || !event.candidate) return;
        localCandidateQueue.push(
          typeof event.candidate.toJSON === "function"
            ? event.candidate.toJSON()
            : {
                candidate: event.candidate.candidate,
                sdpMid: event.candidate.sdpMid,
                sdpMLineIndex: event.candidate.sdpMLineIndex,
              }
        );
        if (localCandidateTimer === null) {
          localCandidateTimer = window.setTimeout(function () {
            localCandidateTimer = null;
            flushLocalCandidates(gen);
          }, ICE_FLUSH_DELAY_MS);
        }
      };

      scheduleRemoteIcePoll(gen);

      const rawOffer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      let offerSdp = enforceHevcMainTier(rawOffer.sdp || "");
      if (streamConfig.videoPath === "smooth") {
        offerSdp = declinePlayoutDelay(offerSdp);
      }
      await pc.setLocalDescription({ type: rawOffer.type, sdp: offerSdp });

      const offerResp = await apiRequest(
        "POST",
        "/api/webrtc/sessions/" + encodeURIComponent(sessionId) + "/offer",
        { type: rawOffer.type, sdp: offerSdp }
      );
      if (offerResp && offerResp.error && offerResp.error !== "Answer not ready") {
        throw new Error(offerResp.error);
      }
      const answerDesc =
        offerResp && offerResp.answer_ready && offerResp.sdp
          ? { type: offerResp.type || "answer", sdp: offerResp.sdp }
          : await waitForAnswer(sessionId, gen);

      if (gen !== sessionGeneration) return;

      let answerSdp = separateAudioSync(enforceHevcMainTier(answerDesc.sdp || ""));
      playoutDelayActive = hasPlayoutDelayExtension(answerSdp);
      await pc.setRemoteDescription({ type: answerDesc.type || "answer", sdp: answerSdp });

      // Flush buffered remote ICE candidates.
      const buffered = pendingRemoteCandidates.splice(0);
      for (let i = 0; i < buffered.length; i += 1) {
        pc.addIceCandidate(buffered[i]).catch(function () {});
      }

      // Periodically reinforce low-latency receiver hints (matches Vibepollo web client).
      receiverHintTimer = window.setInterval(function () {
        if (gen !== sessionGeneration || !peerConnection) return;
        const receivers = peerConnection.getReceivers();
        for (let i = 0; i < receivers.length; i += 1) {
          const r = receivers[i];
          if (r && r.track) {
            minimizeReceiverDelay(r, r.track.kind === "video" ? targetReceiverMs : 20);
          }
        }
      }, 1000);

      gamepadEngine = createGamepadEngine({
        mode: "vibepollo",
        getInputChannel: function () { return inputChannel; },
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
                transportPath: "Vibepollo Native",
                playoutDelayState: playoutDelayActive ? "0 ms ext" : "receiver hint",
              })
            );
          }
        },
      });
      statsMonitor.start();
    } catch (err) {
      await teardownLocalPeer(true);
      throw err;
    }
  }

  function requestKeyframe() {
    if (!inputChannel || inputChannel.readyState !== "open") {
      return false;
    }
    try {
      inputChannel.send(JSON.stringify({ type: "latency_resync" }));
      log("Requested IDR / latency_resync from Vibepollo");
      return true;
    } catch (_err) {
      return false;
    }
  }

  async function stopSession() {
    sessionGeneration += 1;
    await teardownLocalPeer(true);
  }

  async function stopHostApp() {
    sessionGeneration += 1;
    await teardownLocalPeer(true);
    await apiRequest("POST", "/api/apps/close", {});
  }

  async function disconnect() {
    sessionGeneration += 1;
    await teardownLocalPeer(true);
  }

  return {
    backend: "vibepollo-native",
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
