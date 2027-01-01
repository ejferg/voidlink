/**
 * Chrome 85–safe WebRTC video capability probing, SDP hardening, and low-latency
 * receiver tuning for Samsung Tizen 6.5 (Chromium M85) through Tizen 10 (M108+).
 */

import {
  PLAYOUT_DELAY_URI,
  applyVideoBitrateFloor,
  declinePlayoutDelay,
  enforceHevcMainTier,
  ensureH264LevelForResolution,
  hasPlayoutDelayExtension,
  isHevcMain10,
  isHevcMainTier,
  parseFmtpParam,
  sdpOffersCodec,
  separateAudioSync,
} from "@voidlink/core";

export {
  PLAYOUT_DELAY_URI,
  applyVideoBitrateFloor,
  declinePlayoutDelay,
  enforceHevcMainTier,
  ensureH264LevelForResolution,
  hasPlayoutDelayExtension,
  parseFmtpParam,
  separateAudioSync,
};

const VIDEO_MIME_TYPES = {
  h264: ["video/h264"],
  hevc: ["video/h265", "video/hevc"],
  av1: ["video/av1"],
};

function getPeerConnectionCtor() {
  if (typeof window !== "undefined") {
    if (typeof window.RTCPeerConnection === "function") {
      return window.RTCPeerConnection;
    }
    if (typeof window.webkitRTCPeerConnection === "function") {
      return window.webkitRTCPeerConnection;
    }
  }
  return null;
}

export function createPeerConnectionInstance(config) {
  const Ctor = getPeerConnectionCtor();
  if (!Ctor) {
    throw new Error("RTCPeerConnection is unavailable in this browser.");
  }
  return new Ctor(config || {});
}

export function getVideoRtpCapabilities() {
  try {
    if (
      typeof RTCRtpReceiver !== "undefined" &&
      typeof RTCRtpReceiver.getCapabilities === "function"
    ) {
      const caps = RTCRtpReceiver.getCapabilities("video");
      if (caps && Array.isArray(caps.codecs) && caps.codecs.length > 0) {
        return caps;
      }
    }
  } catch (_err) {
    // Fallback below.
  }
  try {
    if (
      typeof RTCRtpSender !== "undefined" &&
      typeof RTCRtpSender.getCapabilities === "function"
    ) {
      const caps = RTCRtpSender.getCapabilities("video");
      if (caps && Array.isArray(caps.codecs) && caps.codecs.length > 0) {
        return caps;
      }
    }
  } catch (_err) {
    // Ignored.
  }
  return null;
}

function normalizeMime(codec) {
  return codec && typeof codec.mimeType === "string"
    ? codec.mimeType.toLowerCase()
    : "";
}

async function probeTenBitDecode(contentType) {
  try {
    const mc =
      typeof navigator !== "undefined" ? navigator.mediaCapabilities : null;
    if (!mc || typeof mc.decodingInfo !== "function") {
      return false;
    }
    const res = await mc.decodingInfo({
      type: "media-source",
      video: {
        contentType: contentType,
        width: 1920,
        height: 1080,
        bitrate: 20000000,
        framerate: 60,
      },
    });
    return Boolean(res && res.supported);
  } catch (_err) {
    return false;
  }
}

/**
 * Synchronous WebRTC receiver codec capability check for UI badges & safe
 * negotiation fallback (H.264 / HEVC / AV1). Always treats H.264 as available.
 */
export function getSupportedWebRtcVideoCodecs() {
  const result = { h264: true, hevc: false, av1: false };
  const caps = getVideoRtpCapabilities();
  if (!caps || !Array.isArray(caps.codecs) || caps.codecs.length === 0) {
    return result;
  }
  for (let i = 0; i < caps.codecs.length; i += 1) {
    const mime = normalizeMime(caps.codecs[i]);
    if (mime === "video/h264") result.h264 = true;
    else if (mime === "video/h265" || mime === "video/hevc") result.hevc = true;
    else if (mime === "video/av1") result.av1 = true;
  }
  return result;
}

/**
 * Dynamically probes local WebRTC receive codec capabilities (H.264, HEVC, AV1)
 * and 10-bit HDR decode readiness without relying on post-Chrome 85 APIs.
 */
export async function probeLocalVideoCapabilities() {
  const result = {
    h264: { supported: true, hdr: false },
    hevc: { supported: false, hdr: false },
    av1: { supported: false, hdr: false },
  };

  const Ctor = getPeerConnectionCtor();
  if (!Ctor) {
    result.h264.supported = false;
    return result;
  }

  const rtpCaps = getVideoRtpCapabilities();
  let offerSdp = "";
  let probePc = null;
  try {
    probePc = new Ctor();
    if (typeof probePc.addTransceiver === "function") {
      probePc.addTransceiver("video", { direction: "recvonly" });
    }
    const offer = await probePc.createOffer({ offerToReceiveVideo: true });
    offerSdp = offer && typeof offer.sdp === "string" ? offer.sdp : "";
  } catch (_err) {
    // Continue with RTCRtpReceiver.getCapabilities fallback.
  } finally {
    if (probePc) {
      try {
        probePc.close();
      } catch (_err) {
        // Ignored.
      }
    }
  }

  const codecs = rtpCaps && Array.isArray(rtpCaps.codecs) ? rtpCaps.codecs : [];
  const rtpHas = function (encoding) {
    const mimes = VIDEO_MIME_TYPES[encoding] || [];
    return codecs.some(function (c) {
      return mimes.indexOf(normalizeMime(c)) !== -1;
    });
  };

  const hevcSupported = offerSdp ? sdpOffersCodec(offerSdp, "hevc") : rtpHas("hevc");
  const av1Supported = offerSdp ? sdpOffersCodec(offerSdp, "av1") : rtpHas("av1");

  const hasHevcMain10Rtp = codecs.some(function (c) {
    return (
      VIDEO_MIME_TYPES.hevc.indexOf(normalizeMime(c)) !== -1 &&
      isHevcMain10(c.sdpFmtpLine)
    );
  });

  const [hevc10, av110] = await Promise.all([
    hevcSupported ? probeTenBitDecode('video/mp4; codecs="hvc1.2.4.L153.B0"') : Promise.resolve(false),
    av1Supported ? probeTenBitDecode('video/webm; codecs="av01.0.08M.10"') : Promise.resolve(false),
  ]);

  result.hevc.supported = hevcSupported;
  // On Tizen TVs, HEVC Main10 may be supported via RTP profile-id=2 even if
  // mediaCapabilities does not report dynamic-range: high in desktop mode.
  result.hevc.hdr = hevcSupported && (hasHevcMain10Rtp || hevc10);
  result.av1.supported = av1Supported;
  result.av1.hdr = av1Supported && av110;
  return result;
}

/**
 * Selects preferred RTCRtpCodec entries for transceiver.setCodecPreferences().
 * Enforces HEVC Main tier (tier-flag=0) preference to prevent Chromium rejects
 * at >60 Mbps, and keeps remaining codecs as tail entries to preserve fmtp lines.
 */
export function selectPreferredVideoCodecs(encoding, hdr) {
  const caps = getVideoRtpCapabilities();
  if (!caps || !Array.isArray(caps.codecs) || caps.codecs.length === 0) {
    return [];
  }
  const mimes = VIDEO_MIME_TYPES[encoding] || [];
  let matches = caps.codecs.filter(function (codec) {
    return mimes.indexOf(normalizeMime(codec)) !== -1;
  });

  if (encoding === "hevc") {
    const mainTier = matches.filter(function (c) {
      return isHevcMainTier(c.sdpFmtpLine);
    });
    if (mainTier.length > 0) {
      matches = mainTier;
    }
    if (hdr) {
      const main10 = matches.filter(function (c) {
        return isHevcMain10(c.sdpFmtpLine);
      });
      if (main10.length > 0) {
        matches = main10;
      }
    } else {
      const main8 = matches.filter(function (c) {
        return !isHevcMain10(c.sdpFmtpLine);
      });
      if (main8.length > 0) {
        matches = main8;
      }
    }
  } else if (encoding === "h264") {
    const pm1 = matches.filter(function (c) {
      return /(?:^|;)\s*packetization-mode=1(?:;|$)/i.test(c.sdpFmtpLine || "");
    });
    if (pm1.length > 0) {
      matches = pm1;
    }
  }

  if (matches.length === 0) {
    return [];
  }

  const rest = caps.codecs.filter(function (codec) {
    return matches.indexOf(codec) === -1;
  });
  return matches.concat(rest);
}

/**
 * Requests minimum jitter buffer delay on an RTCRtpReceiver.
 * Uses jitterBufferTarget (ms) on Chromium 113+ and playoutDelayHint (s) on
 * older Tizen 6.5 (Chromium M85) builds.
 */
export function minimizeReceiverDelay(receiver, targetMs) {
  if (!receiver) {
    return null;
  }
  const ms = typeof targetMs === "number" && isFinite(targetMs) && targetMs >= 0 ? targetMs : 0;
  try {
    if ("jitterBufferTarget" in receiver) {
      receiver.jitterBufferTarget = ms;
      return "jitterBufferTarget";
    }
  } catch (_err) {
    // Fall through to playoutDelayHint.
  }
  try {
    if ("playoutDelayHint" in receiver) {
      receiver.playoutDelayHint = ms / 1000;
      return "playoutDelayHint";
    }
  } catch (_err) {
    // Ignored.
  }
  return null;
}
