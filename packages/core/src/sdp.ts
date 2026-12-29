/**
 * Pure, environment-agnostic WebRTC SDP munging and H.264/HEVC parameter
 * helpers shared across VoidLink clients.
 *
 * Strictly ES2020 / Chrome 80 compatible with zero DOM or browser globals.
 */

import type { VideoCodec } from "./types.js";

export const PLAYOUT_DELAY_URI =
  "http://www.webrtc.org/experiments/rtp-hdrext/playout-delay";

const AUDIO_STREAM_SUFFIX = "-audio";

export interface BitrateFloorOptions {
  width?: number;
  height?: number;
}

export function parseFmtpParam(fmtp: string | null | undefined, key: string): string | null {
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

export function isHevcMain10(fmtp: string | null | undefined): boolean {
  const profileId = parseFmtpParam(fmtp, "profile-id");
  const profileSpace = parseFmtpParam(fmtp, "profile-space");
  const parsedProfile = profileId === null ? 1 : Number(profileId);
  const parsedSpace = profileSpace === null ? 0 : Number(profileSpace);
  return parsedSpace === 0 && parsedProfile === 2;
}

export function isHevcMainTier(fmtp: string | null | undefined): boolean {
  const tierFlag = parseFmtpParam(fmtp, "tier-flag");
  return tierFlag === null || Number(tierFlag) === 0;
}

export function sdpOffersCodec(sdp: string, encoding: VideoCodec): boolean {
  if (typeof sdp !== "string" || !sdp) {
    return false;
  }
  const wanted: Record<string, boolean> =
    encoding === "hevc" ? { h265: true, hevc: true } : { [encoding]: true };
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

function renameStreamId(streamId: string): string {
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
export function separateAudioSync(sdp: string): string {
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
        .replace(/^(a=msid:)(\S+)/, function (_m, prefix: string, id: string) {
          return prefix + renameStreamId(id);
        })
        .replace(/^(a=ssrc:\d+ msid:)(\S+)/, function (_m, prefix: string, id: string) {
          return prefix + renameStreamId(id);
        });
    })
    .join(nl);
}

/**
 * Removes the playout-delay RTP header extension from an SDP (used only when
 * the user explicitly selects TV-smoothed pacing).
 */
export function declinePlayoutDelay(sdp: string): string {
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
export function ensureH264LevelForResolution(params: string, width?: number): string {
  if (!width || Number(width) < 2560) {
    return params;
  }
  return params.replace(
    /\bprofile-level-id=([0-9a-f]{4})([0-9a-f]{2})\b/gi,
    function (match: string, prefix: string, levelHex: string) {
      const levelVal = parseInt(levelHex, 16);
      if (!isFinite(levelVal) || levelVal >= 0x33) {
        return match;
      }
      return "profile-level-id=" + prefix + "33";
    }
  );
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
export function applyVideoBitrateFloor(
  sdp: string,
  targetBitrateKbps: number,
  options?: BitrateFloorOptions
): string {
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

  const h264Pts: Record<string, boolean> = {};
  const videoCodecPts: Record<string, boolean> = {};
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

  const out: string[] = [];
  inVideo = false;
  let insertedBandwidth = false;

  const pushBandwidthLines = function (): void {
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

    if (/^b=(?:AS|TIAS):/i.test(line)) {
      pushBandwidthLines();
      continue;
    }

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
      params = params
        .split(";")
        .map(function (p) {
          return p.trim();
        })
        .filter(function (p) {
          return Boolean(p) && !/^x-google-(?:max|start|min)-bitrate=/i.test(p);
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
export function enforceHevcMainTier(sdp: string): string {
  if (typeof sdp !== "string" || !sdp) {
    return sdp;
  }
  const nl = sdp.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
  const lines = sdp.split(nl);
  const hevcPts: Record<string, boolean> = {};
  let inVideo = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.indexOf("m=") === 0) {
      inVideo = line.indexOf("m=video") === 0;
      continue;
    }
    if (inVideo && /^a=rtpmap:(\d+)\s+(?:H265|HEVC)\/90000/i.test(line)) {
      const m = line.match(/^a=rtpmap:(\d+)/);
      if (m) {
        hevcPts[m[1]] = true;
      }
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
export function hasPlayoutDelayExtension(sdp: string): boolean {
  return typeof sdp === "string" && sdp.indexOf(PLAYOUT_DELAY_URI) !== -1;
}
