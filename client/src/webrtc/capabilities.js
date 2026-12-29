/**
 * Chrome 85–safe WebRTC video capability probing, SDP hardening, and low-latency
 * receiver tuning for Samsung Tizen 6.5 (Chromium M85) through Tizen 10 (M108+).
 */

export const PLAYOUT_DELAY_URI =
  "http://www.webrtc.org/experiments/rtp-hdrext/playout-delay";
const AUDIO_STREAM_SUFFIX = "-audio";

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

export function parseFmtpParam(fmtp, key) {
  if (typeof fmtp !== "string" || !fmtp) {
    return null;
  }
  const lowerKey = key.toLowerCase() + "=";
  const parts = fmtp.split(";");
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i].trim();
    if (entry.toLowerCase().indexOf(lowerKey) === 0) {
      return entry.slice(lowerKey.length).trim();
    }
  }
  return null;
}

function isHevcMain10(fmtp) {
  const profileId = parseFmtpParam(fmtp, "profile-id");
  const profileSpace = parseFmtpParam(fmtp, "profile-space");
  const parsedProfile = profileId === null ? 1 : Number(profileId);
  const parsedSpace = profileSpace === null ? 0 : Number(profileSpace);
  return parsedSpace === 0 && parsedProfile === 2;
}

function isHevcMainTier(fmtp) {
  const tierFlag = parseFmtpParam(fmtp, "tier-flag");
  return tierFlag === null || Number(tierFlag) === 0;
}

function sdpOffersCodec(sdp, encoding) {
  if (typeof sdp !== "string" || !sdp) {
    return false;
  }
  const wanted =
    encoding === "hevc"
      ? { h265: true, hevc: true }
      : { [encoding]: true };
  let inVideo = false;
  const lines = sdp.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.indexOf("m=") === 0) {
      inVideo = line.indexOf("m=video") === 0;
      continue;
    }
    if (!inVideo || line.indexOf("a=rtpmap:") !== 0) {
      continue;
    }
    const spaceIdx = line.indexOf(" ");
    if (spaceIdx < 0) continue;
    const codecName = line.slice(spaceIdx + 1).split("/")[0].trim().toLowerCase();
    if (wanted[codecName]) {
      return true;
    }
  }
  return false;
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

function renameStreamId(streamId) {
  if (
    !streamId ||
    streamId === "-" ||
    streamId.slice(-AUDIO_STREAM_SUFFIX.length) === AUDIO_STREAM_SUFFIX
  ) {
    return streamId;
  }
  return streamId + AUDIO_STREAM_SUFFIX;
}

/**
 * Separates audio into its own media stream ID so Chromium's WebRTC A/V sync
 * never holds video frames waiting on the deeper audio jitter buffer.
 */
export function separateAudioSync(sdp) {
  if (typeof sdp !== "string" || !sdp) {
    return sdp;
  }
  const nl = sdp.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  let inAudio = false;
  return sdp
    .split(nl)
    .map(function (line) {
      if (line.indexOf("m=") === 0) {
        inAudio = line.indexOf("m=audio") === 0;
        return line;
      }
      if (!inAudio) {
        return line;
      }
      return line
        .replace(/^(a=msid:)(\S+)/, function (_m, prefix, id) {
          return prefix + renameStreamId(id);
        })
        .replace(/^(a=ssrc:\d+ msid:)(\S+)/, function (_m, prefix, id) {
          return prefix + renameStreamId(id);
        });
    })
    .join(nl);
}

/**
 * Removes the playout-delay RTP header extension from an SDP (used only when
 * the user explicitly selects TV-smoothed pacing).
 */
export function declinePlayoutDelay(sdp) {
  if (typeof sdp !== "string" || !sdp) {
    return sdp;
  }
  const nl = sdp.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  return sdp
    .split(nl)
    .filter(function (line) {
      return (
        !/^a=extmap:\d+(\/\w+)?\s/.test(line) ||
        line.split(/\s+/)[1] !== PLAYOUT_DELAY_URI
      );
    })
    .join(nl);
}

/**
 * Upgrades H.264 profile-level-id level byte to at least Level 5.1 (0x33) when
 * streaming >= 2560px wide (1440p60 / 4K60) so SDP munging never clamps H.264
 * to Level 4.2 (1080p60 max). Preserves profile & constraint bytes intact.
 */
function ensureH264LevelForResolution(params, width) {
  if (!width || Number(width) < 2560) {
    return params;
  }
  return params.replace(/\bprofile-level-id=([0-9a-f]{4})([0-9a-f]{2})\b/gi, function (match, prefix, levelHex) {
    const levelVal = parseInt(levelHex, 16);
    if (!isFinite(levelVal) || levelVal >= 0x33) {
      return match;
    }
    return "profile-level-id=" + prefix + "33";
  });
}

/**
 * Applies defensive WebRTC video bitrate floor & bandwidth hints to an SDP
 * offer/answer so WebRTC congestion control does not collapse to 1-2 Mbps on
 * static/black frames before full-screen cross-fades or scene transitions:
 *  - Sets RFC 4566 media bandwidth lines `b=AS:<maxKbps>` and `b=TIAS:<maxBps>`
 *    in the `m=video` section.
 *  - Appends `x-google-max-bitrate`, `x-google-start-bitrate` (~85%), and
 *    `x-google-min-bitrate` (~70%) to H.264 (and HEVC/AV1) `a=fmtp:<pt>` lines
 *    while preserving all existing fmtp parameters and CRLF line endings.
 *  - Ensures H.264 `profile-level-id` allows at least Level 5.1 for 1440p / 4K.
 */
export function applyVideoBitrateFloor(sdp, targetBitrateKbps, options) {
  if (typeof sdp !== "string" || !sdp) {
    return sdp;
  }
  const rawKbps = Number(targetBitrateKbps);
  if (!isFinite(rawKbps) || rawKbps <= 0) {
    return sdp;
  }
  const opts = options || {};
  const maxKbps = Math.min(120000, Math.max(5000, Math.round(rawKbps)));
  const maxBps = maxKbps * 1000;
  const startKbps = Math.max(4000, Math.round(maxKbps * 0.85));
  const minKbps = Math.max(3500, Math.round(maxKbps * 0.7));

  const nl = sdp.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  const hadTrailingNl = sdp.slice(-nl.length) === nl;
  const rawLines = hadTrailingNl ? sdp.slice(0, -nl.length).split(nl) : sdp.split(nl);

  // First pass: identify H.264 (and HEVC/AV1) payload types inside m=video
  const h264Pts = {};
  const videoCodecPts = {};
  let inVideo = false;
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line.indexOf("m=") === 0) {
      inVideo = line.indexOf("m=video") === 0;
      continue;
    }
    if (!inVideo) continue;
    const rtpmap = line.match(/^a=rtpmap:(\d+)\s+([A-Za-z0-9-]+)\/90000/i);
    if (!rtpmap) continue;
    const pt = rtpmap[1];
    const codec = rtpmap[2].toUpperCase();
    if (codec === "H264") {
      h264Pts[pt] = true;
      videoCodecPts[pt] = true;
    } else if (codec === "H265" || codec === "HEVC" || codec === "AV1") {
      videoCodecPts[pt] = true;
    }
  }

  // Second pass: rebuild m=video with clean b=AS / b=TIAS and updated a=fmtp lines
  const out = [];
  inVideo = false;
  let insertedBandwidth = false;

  const pushBandwidthLines = function () {
    if (insertedBandwidth) return;
    insertedBandwidth = true;
    out.push("b=AS:" + String(maxKbps));
    out.push("b=TIAS:" + String(maxBps));
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line.indexOf("m=") === 0) {
      inVideo = line.indexOf("m=video") === 0;
      insertedBandwidth = false;
      out.push(line);
      continue;
    }
    if (!inVideo) {
      out.push(line);
      continue;
    }

    // Replace existing b=AS / b=TIAS in m=video with configured bitrate values
    if (/^b=(?:AS|TIAS):/i.test(line)) {
      pushBandwidthLines();
      continue;
    }

    // Insert b= lines cleanly right after c= line, or before first a= line if no c=
    if (line.indexOf("c=") === 0) {
      out.push(line);
      pushBandwidthLines();
      continue;
    }
    if (!insertedBandwidth && line.indexOf("a=") === 0) {
      pushBandwidthLines();
    }

    const fmtpMatch = line.match(/^a=fmtp:(\d+)\s+(.*)$/);
    if (fmtpMatch && videoCodecPts[fmtpMatch[1]]) {
      const pt = fmtpMatch[1];
      let params = fmtpMatch[2].trim();
      // Remove any pre-existing x-google-*-bitrate params cleanly without breaking delimiters
      params = params
        .split(";")
        .map(function (p) { return p.trim(); })
        .filter(function (p) {
          return p && !/^x-google-(?:max|start|min)-bitrate=/i.test(p);
        })
        .join(";");
      if (h264Pts[pt]) {
        params = ensureH264LevelForResolution(params, opts.width);
      }
      const bitrateHints =
        "x-google-max-bitrate=" +
        String(maxKbps) +
        ";x-google-start-bitrate=" +
        String(startKbps) +
        ";x-google-min-bitrate=" +
        String(minKbps);
      const nextParams = params ? params + ";" + bitrateHints : bitrateHints;
      out.push("a=fmtp:" + pt + " " + nextParams);
      continue;
    }

    out.push(line);
  }

  return out.join(nl) + (hadTrailingNl ? nl : "");
}

/**
 * Ensures H265/HEVC fmtp lines in an SDP offer/answer advertise Main tier
 * (tier-flag=0) rather than High tier (tier-flag=1), which Chromium rejects
 * above 60 Mbps on Tizen/desktop builds.
 */
export function enforceHevcMainTier(sdp) {
  if (typeof sdp !== "string" || !sdp) {
    return sdp;
  }
  const nl = sdp.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  const lines = sdp.split(nl);
  const hevcPts = {};
  let inVideo = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.indexOf("m=") === 0) {
      inVideo = line.indexOf("m=video") === 0;
      continue;
    }
    if (inVideo && /^a=rtpmap:(\d+)\s+(?:H265|HEVC)\/90000/i.test(line)) {
      const pt = line.match(/^a=rtpmap:(\d+)/)[1];
      hevcPts[pt] = true;
    }
  }
  if (Object.keys(hevcPts).length === 0) {
    return sdp;
  }
  inVideo = false;
  return lines
    .map(function (line) {
      if (line.indexOf("m=") === 0) {
        inVideo = line.indexOf("m=video") === 0;
        return line;
      }
      if (!inVideo) return line;
      const m = line.match(/^a=fmtp:(\d+)\s+(.*)$/);
      if (!m || !hevcPts[m[1]]) return line;
      const params = m[2].replace(/\btier-flag=1\b/gi, "tier-flag=0");
      return "a=fmtp:" + m[1] + " " + params;
    })
    .join(nl);
}

/**
 * Inspects an SDP to see whether the playout-delay RTP extension is negotiated.
 */
export function hasPlayoutDelayExtension(sdp) {
  return typeof sdp === "string" && sdp.indexOf(PLAYOUT_DELAY_URI) !== -1;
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
