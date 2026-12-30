/**
 * Pure, environment-agnostic Vibepollo capability normalization, host x client
 * codec intersection, readiness checks, high-bitrate step clamping, and Tizen
 * 4K/120 FPS safety guards.
 *
 * Strictly ES2020 / Chrome 80+ safe, zero DOM or Node globals.
 */

import type { VideoCodec, VideoModeCapability } from "./types.js";

export const VIDEO_CODEC_ORDER: readonly VideoCodec[] = ["h264", "hevc", "av1"];

export const SELECTABLE_BITRATES_KBPS: readonly number[] = [
  10000,
  15000,
  20000,
  25000,
  30000,
  40000,
  50000,
  60000,
  80000,
  100000,
  120000,
];

export const HIGH_BITRATE_NIC_THRESHOLD_KBPS = 60000;
export const HIGH_BITRATE_NIC_HINT =
  "Bitrates above 60 Mbps require strong Wi-Fi or Gigabit Ethernet; lower bitrate if you notice stutter.";

export const TIZEN_HIGH_RES_MAX_FPS = 60;
export const TIZEN_4K_MAX_FPS = TIZEN_HIGH_RES_MAX_FPS;
export const TIZEN_HIGH_RES_FPS_HINT =
  "1440p and 4K max out at 60 FPS on TV WebRTC decoders; choose 1080p for 120 FPS.";
export const TIZEN_4K_FPS_HINT = TIZEN_HIGH_RES_FPS_HINT;
export const TIZEN_HEVC_UNSUPPORTED_CAPTION = "Unsupported by Tizen WebRTC decoder";

/**
 * Pure Tizen WebView platform detector usable in both browser and Node/test runtimes.
 */
export function isTizenWebViewEnvironment(
  win?: { tizen?: unknown } | null,
  nav?: { userAgent?: string } | null
): boolean {
  const g = typeof globalThis !== "undefined" ? (globalThis as Record<string, unknown>) : null;
  const w =
    win !== undefined
      ? win
      : g && typeof g.window === "object" && g.window !== null
        ? (g.window as { tizen?: unknown })
        : null;
  const n =
    nav !== undefined
      ? nav
      : g && typeof g.navigator === "object" && g.navigator !== null
        ? (g.navigator as { userAgent?: string })
        : null;
  if (w && "tizen" in w && w.tizen !== undefined) {
    return true;
  }
  const ua = n && typeof n.userAgent === "string" ? n.userAgent : "";
  return /Tizen/i.test(ua);
}

export interface NormalizeCapabilitiesOptions {
  /** When true, defaults codecs to H.264 and clamps 1440p/4K videoModes to <= 60 FPS. */
  isTizenWebView?: boolean;
}

export interface RawVibepolloCodecEntry {
  supported?: boolean;
  hdr?: boolean;
}

export interface RawVibepolloAvailability {
  state?: string;
  reason?: string;
}

export interface RawVibepolloLimits {
  min_bitrate_kbps?: number;
  max_bitrate_kbps?: number;
  min_dimension?: number;
  max_dimension?: number;
  min_fps?: number;
  max_fps?: number;
}

export interface RawVibepolloCapabilities {
  enabled?: boolean;
  availability?: RawVibepolloAvailability;
  hdr_policy?: string;
  hdr_policy_allows?: boolean;
  codecs?: Partial<Record<VideoCodec, RawVibepolloCodecEntry>>;
  limits?: RawVibepolloLimits;
}

export interface NormalizedCodecCapability {
  supported: boolean;
  hdr: boolean;
}

export interface NormalizedCapabilityLimits {
  minBitrateKbps: number;
  maxBitrateKbps: number;
  minDimension: number;
  maxDimension: number;
  minFps: number;
  maxFps: number;
}

export interface NormalizedVibepolloCapabilities {
  backend: "vibepollo-native";
  enabled: boolean;
  availability: {
    state: string;
    reason: string;
  };
  hdrPolicy: string;
  hdrPolicyAllows: boolean;
  codecs: Record<VideoCodec, NormalizedCodecCapability>;
  supportedCodecs: VideoCodec[];
  hdrCodecs: VideoCodec[];
  limits: NormalizedCapabilityLimits;
  maxFps: number;
  maxBitrateKbps: number;
  videoModes: VideoModeCapability[];
  bitratesKbps: number[];
  supportsLiveBitrate: false;
  supportsIdrResync: true;
  supportsVirtualDisplay: true;
}

export type LocalCodecInputEntry = boolean | { supported?: boolean; hdr?: boolean } | undefined;

export interface LocalVideoCodecCapabilities {
  h264?: LocalCodecInputEntry;
  hevc?: LocalCodecInputEntry;
  av1?: LocalCodecInputEntry;
}

export interface CodecIntersectionEntry {
  codec: VideoCodec;
  supported: boolean;
  hostSupported: boolean;
  localSupported: boolean;
  hdrSupported: boolean;
  reason: "" | "host" | "client" | "both";
  caption: string;
}

export interface IntersectedVideoCodecs {
  byCodec: Record<VideoCodec, CodecIntersectionEntry>;
  supportedCodecs: VideoCodec[];
  hdrCodecs: VideoCodec[];
}

export interface IntersectCodecOptions {
  /** When true, requires explicit local 10-bit/HDR confirmation before allowing HDR. */
  isTizenWebView?: boolean;
  /** True only when local receiver/display confirmed 10-bit HDR decode support. */
  localHdrConfirmed?: boolean;
}

export interface EffectiveCodecResolution {
  codec: VideoCodec;
  hdr: boolean;
  fellBack: boolean;
  fallbackReason: string;
  intersection: IntersectedVideoCodecs;
}

export interface TizenFpsGuardResult {
  fps: number;
  capped: boolean;
  maxAllowedFps: number;
  allow120Fps: boolean;
  reason: string;
}

interface DefaultModeTemplate {
  width: number;
  height: number;
  frameRates: readonly number[];
  defaultBitrateKbps: number;
  hdrSupported: boolean;
}

const DEFAULT_VIDEO_MODES: readonly DefaultModeTemplate[] = [
  { width: 1280, height: 720, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 12000, hdrSupported: false },
  { width: 1920, height: 1080, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 25000, hdrSupported: true },
  { width: 2560, height: 1440, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 40000, hdrSupported: true },
  { width: 3840, height: 2160, frameRates: [30, 60, 90, 120], defaultBitrateKbps: 60000, hdrSupported: true },
];

function positiveNumber(val: unknown, fallback: number): number {
  return typeof val === "number" && isFinite(val) && val > 0 ? val : fallback;
}

function nonNegativeNumber(val: unknown, fallback: number): number {
  return typeof val === "number" && isFinite(val) && val >= 0 ? val : fallback;
}

/**
 * Normalizes a raw `GET /api/webrtc/capabilities` response from Nonary/Vibepollo.
 */
export function normalizeVibepolloCapabilities(
  rawCaps?: RawVibepolloCapabilities | null,
  options?: NormalizeCapabilitiesOptions
): NormalizedVibepolloCapabilities {
  const opts = options || {};
  const isTizenWebView =
    opts.isTizenWebView !== undefined
      ? Boolean(opts.isTizenWebView)
      : isTizenWebViewEnvironment();
  const caps = rawCaps || {};
  const rawCodecs = caps.codecs || {};
  const hdrPolicyAllows = caps.hdr_policy_allows !== false;

  const h264Supported = !rawCodecs.h264 || rawCodecs.h264.supported !== false;
  const h264Hdr = Boolean(h264Supported && rawCodecs.h264 && rawCodecs.h264.hdr && hdrPolicyAllows);

  const hevcSupported = Boolean(rawCodecs.hevc && rawCodecs.hevc.supported);
  const hevcHdr = Boolean(hevcSupported && rawCodecs.hevc && rawCodecs.hevc.hdr && hdrPolicyAllows);

  const av1Supported = Boolean(rawCodecs.av1 && rawCodecs.av1.supported);
  const av1Hdr = Boolean(av1Supported && rawCodecs.av1 && rawCodecs.av1.hdr && hdrPolicyAllows);

  const codecs: Record<VideoCodec, NormalizedCodecCapability> = {
    h264: { supported: h264Supported, hdr: h264Hdr },
    hevc: { supported: hevcSupported, hdr: hevcHdr },
    av1: { supported: av1Supported, hdr: av1Hdr },
  };

  const supportedCodecs: VideoCodec[] = [];
  const hdrCodecs: VideoCodec[] = [];
  for (let i = 0; i < VIDEO_CODEC_ORDER.length; i += 1) {
    const codec = VIDEO_CODEC_ORDER[i];
    if (codecs[codec].supported) {
      supportedCodecs.push(codec);
      if (codecs[codec].hdr) {
        hdrCodecs.push(codec);
      }
    }
  }
  if (supportedCodecs.length === 0) {
    codecs.h264.supported = true;
    supportedCodecs.push("h264");
  }

  const rawLimits = caps.limits || {};
  const minBitrateKbps = nonNegativeNumber(rawLimits.min_bitrate_kbps, 0);
  const maxBitrateKbps = positiveNumber(rawLimits.max_bitrate_kbps, 120000);
  const minDimension = positiveNumber(rawLimits.min_dimension, 64);
  const maxDimension = positiveNumber(rawLimits.max_dimension, 16384);
  const minFps = positiveNumber(rawLimits.min_fps, 1);
  const maxFps = positiveNumber(rawLimits.max_fps, 120);

  const videoModes: VideoModeCapability[] = DEFAULT_VIDEO_MODES.map(function (mode) {
    const isHighResMode = mode.width >= 2560 || mode.height >= 1440;
    const modeMaxFps =
      isTizenWebView && isHighResMode ? Math.min(TIZEN_HIGH_RES_MAX_FPS, maxFps) : maxFps;
    const rates = mode.frameRates.filter(function (r) {
      return r >= minFps && r <= modeMaxFps;
    });
    const modeCodecs = isTizenWebView
      ? supportedCodecs.filter(function (c) {
          return c !== "hevc";
        })
      : mode.width >= 3840
        ? supportedCodecs.filter(function (c) {
            return c !== "h264";
          })
        : supportedCodecs.slice();
    const effectiveCodecs = modeCodecs.length > 0 ? modeCodecs : supportedCodecs.slice();
    const defaultCodec: VideoCodec = isTizenWebView
      ? "h264"
      : effectiveCodecs.indexOf("hevc") !== -1
        ? "hevc"
        : effectiveCodecs[0];
    return {
      width: mode.width,
      height: mode.height,
      fps: 60,
      frameRates: rates.length > 0 ? rates : [60],
      codecs: effectiveCodecs,
      hdrCodecs: mode.hdrSupported ? hdrCodecs.slice() : [],
      defaultCodec: defaultCodec,
      defaultBitrateKbps: Math.min(mode.defaultBitrateKbps, maxBitrateKbps),
      hdrSupported: mode.hdrSupported && hdrCodecs.length > 0,
    };
  });

  const filteredBitrates = SELECTABLE_BITRATES_KBPS.filter(function (b) {
    return b >= minBitrateKbps && b <= maxBitrateKbps;
  });

  const rawAvail = caps.availability || {};
  const availState =
    typeof rawAvail.state === "string" && rawAvail.state.trim()
      ? rawAvail.state.trim()
      : "ready";
  const availReason =
    typeof rawAvail.reason === "string" ? rawAvail.reason.trim() : "";

  return {
    backend: "vibepollo-native",
    enabled: caps.enabled !== false,
    availability: {
      state: availState,
      reason: availReason,
    },
    hdrPolicy: typeof caps.hdr_policy === "string" && caps.hdr_policy.trim() ? caps.hdr_policy.trim() : "automatic",
    hdrPolicyAllows: hdrPolicyAllows,
    codecs: codecs,
    supportedCodecs: supportedCodecs,
    hdrCodecs: hdrCodecs,
    limits: {
      minBitrateKbps: minBitrateKbps,
      maxBitrateKbps: maxBitrateKbps,
      minDimension: minDimension,
      maxDimension: maxDimension,
      minFps: minFps,
      maxFps: maxFps,
    },
    maxFps: maxFps,
    maxBitrateKbps: maxBitrateKbps,
    videoModes: videoModes,
    bitratesKbps:
      filteredBitrates.length > 0
        ? filteredBitrates
        : [Math.max(10000, Math.min(120000, maxBitrateKbps))],
    supportsLiveBitrate: false,
    supportsIdrResync: true,
    supportsVirtualDisplay: true,
  };
}

/**
 * Inspects host WebRTC readiness (`enabled` and `availability.state`).
 * Returns a human-readable error message if the host is not ready, or `null` when ready.
 */
export function getHostReadinessError(
  caps?: {
    enabled?: boolean;
    availability?: { state?: string; reason?: string };
  } | null
): string | null {
  if (!caps) {
    return null;
  }
  const avail = caps.availability || {};
  const state = typeof avail.state === "string" ? avail.state.trim() : "";
  const reason = typeof avail.reason === "string" ? avail.reason.trim() : "";

  if (caps.enabled === false) {
    return reason || "Native WebRTC is disabled on this Vibepollo host.";
  }
  if (state && state.toLowerCase() !== "ready") {
    return reason || "Vibepollo WebRTC is not ready (state: " + state + ").";
  }
  return null;
}

function normalizeLocalCodecEntry(
  entry: LocalCodecInputEntry,
  defaultSupported: boolean
): { supported: boolean; hdr: boolean } {
  if (typeof entry === "boolean") {
    return { supported: entry, hdr: false };
  }
  if (entry && typeof entry === "object") {
    return {
      supported: Boolean(entry.supported),
      hdr: Boolean(entry.supported && entry.hdr),
    };
  }
  return { supported: defaultSupported, hdr: false };
}

/**
 * Intersects host `capabilities.codecs` with local WebRTC receiver capabilities.
 * When `hostCaps` is absent (before connecting to a host), treats host codecs as
 * permissive so local TV capabilities still gate UI controls immediately.
 */
export function intersectVideoCodecs(
  hostCaps:
    | {
        codecs?: Partial<Record<VideoCodec, RawVibepolloCodecEntry>>;
        hdrPolicyAllows?: boolean;
        hdr_policy_allows?: boolean;
      }
    | null
    | undefined,
  localCodecs: LocalVideoCodecCapabilities | null | undefined,
  options?: IntersectCodecOptions
): IntersectedVideoCodecs {
  const opts = options || {};
  const local = localCodecs || {};
  const hostCodecMap = hostCaps && hostCaps.codecs ? hostCaps.codecs : null;
  const hostAllowsHdr = hostCaps
    ? hostCaps.hdrPolicyAllows !== false && hostCaps.hdr_policy_allows !== false
    : true;

  const byCodec = {} as Record<VideoCodec, CodecIntersectionEntry>;
  const supportedCodecs: VideoCodec[] = [];
  const hdrCodecs: VideoCodec[] = [];

  for (let i = 0; i < VIDEO_CODEC_ORDER.length; i += 1) {
    const codec = VIDEO_CODEC_ORDER[i];
    const localNorm = normalizeLocalCodecEntry(local[codec], codec === "h264");

    let hostSupported: boolean;
    let hostHdr: boolean;
    if (hostCodecMap) {
      const hostEntry = hostCodecMap[codec];
      hostSupported = codec === "h264" ? !hostEntry || hostEntry.supported !== false : Boolean(hostEntry && hostEntry.supported);
      hostHdr = Boolean(hostSupported && hostEntry && hostEntry.hdr && hostAllowsHdr);
    } else {
      hostSupported = true;
      hostHdr = codec !== "h264" && hostAllowsHdr;
    }

    // Tizen 6.5–10 Chromium WebView negotiates video/H265 without error but renders
    // a black screen (hardware HEVC is only exposed to proprietary AVPlay).
    const tizenBlocksHevc = Boolean(opts.isTizenWebView && codec === "hevc");
    const effectiveLocalSupported = tizenBlocksHevc ? false : localNorm.supported;

    const supported = hostSupported && effectiveLocalSupported;
    let reason: "" | "host" | "client" | "both" = "";
    let caption = "";
    if (!hostSupported && !effectiveLocalSupported) {
      reason = "both";
      caption = tizenBlocksHevc ? TIZEN_HEVC_UNSUPPORTED_CAPTION : "Not supported by host GPU";
    } else if (!hostSupported) {
      reason = "host";
      caption = "Not supported by host GPU";
    } else if (!effectiveLocalSupported) {
      reason = "client";
      caption = tizenBlocksHevc ? TIZEN_HEVC_UNSUPPORTED_CAPTION : "Not supported by TV";
    }

    const localHdrReady = opts.isTizenWebView
      ? Boolean(opts.localHdrConfirmed && localNorm.hdr)
      : Boolean(localNorm.hdr);
    const hdrSupported = Boolean(supported && hostHdr && localHdrReady);

    byCodec[codec] = {
      codec: codec,
      supported: supported,
      hostSupported: hostSupported,
      localSupported: effectiveLocalSupported,
      hdrSupported: hdrSupported,
      reason: reason,
      caption: caption,
    };

    if (supported) {
      supportedCodecs.push(codec);
      if (hdrSupported) {
        hdrCodecs.push(codec);
      }
    }
  }

  return {
    byCodec: byCodec,
    supportedCodecs: supportedCodecs,
    hdrCodecs: hdrCodecs,
  };
}

/**
 * Resolves the effective stream codec & HDR flag against the host x client intersection.
 * If the requested codec is unsupported by either side (e.g. `av1` on an RTX 30-series host),
 * automatically falls back to `hevc` (if supported by both) and then `h264`, disabling `hdr`
 * if the resulting codec lacks HDR support on either side.
 */
export function resolveEffectiveStreamCodec(
  requestedCodec: unknown,
  requestedHdr: unknown,
  hostCaps:
    | {
        codecs?: Partial<Record<VideoCodec, RawVibepolloCodecEntry>>;
        hdrPolicyAllows?: boolean;
        hdr_policy_allows?: boolean;
      }
    | null
    | undefined,
  localCodecs: LocalVideoCodecCapabilities | null | undefined,
  options?: IntersectCodecOptions
): EffectiveCodecResolution {
  const intersection = intersectVideoCodecs(hostCaps, localCodecs, options);
  const rawCodec = String(requestedCodec || "h264").trim().toLowerCase();
  const normalizedReq: VideoCodec =
    rawCodec === "hevc" || rawCodec === "h265"
      ? "hevc"
      : rawCodec === "av1"
        ? "av1"
        : "h264";
  const wantHdr = Boolean(requestedHdr);

  const reqEntry = intersection.byCodec[normalizedReq];
  if (reqEntry && reqEntry.supported) {
    return {
      codec: normalizedReq,
      hdr: Boolean(wantHdr && reqEntry.hdrSupported),
      fellBack: false,
      fallbackReason: "",
      intersection: intersection,
    };
  }

  // Fallback priority: hevc (when supported by both) -> h264
  const fallbackCodec: VideoCodec = intersection.byCodec.hevc.supported ? "hevc" : "h264";
  const fallbackEntry = intersection.byCodec[fallbackCodec];
  const fallbackHdr = Boolean(wantHdr && fallbackEntry.hdrSupported);
  const detail = reqEntry && reqEntry.caption ? reqEntry.caption : "Unsupported codec";

  return {
    codec: fallbackCodec,
    hdr: fallbackHdr,
    fellBack: true,
    fallbackReason:
      normalizedReq.toUpperCase() +
      " unavailable (" +
      detail +
      "); falling back to " +
      fallbackCodec.toUpperCase(),
    intersection: intersection,
  };
}

/**
 * Enforces Samsung Tizen WebView 60 FPS hardware decoder ceilings at 1440p and 4K
 * while allowing 90/120 FPS at 720p and 1080p when supported by host limits.
 */
export function guardTizenResolutionFps(
  width: number,
  height: number,
  requestedFps: number,
  options?: { isTizen?: boolean; maxHostFps?: number }
): TizenFpsGuardResult {
  const opts = options || {};
  const isTizen = Boolean(opts.isTizen);
  const maxHostFps = positiveNumber(opts.maxHostFps, 120);
  const isHighRes = (Number(width) || 0) >= 2560 || (Number(height) || 0) >= 1440;
  const reqFps = positiveNumber(requestedFps, 60);

  if (isTizen && isHighRes) {
    const maxAllowedFps = Math.min(TIZEN_HIGH_RES_MAX_FPS, maxHostFps);
    const capped = reqFps > maxAllowedFps;
    return {
      fps: capped ? maxAllowedFps : reqFps,
      capped: capped,
      maxAllowedFps: maxAllowedFps,
      allow120Fps: false,
      reason: TIZEN_HIGH_RES_FPS_HINT,
    };
  }

  const maxAllowedFps = Math.min(120, maxHostFps);
  const allow120Fps = maxHostFps >= 120;
  const capped = reqFps > maxAllowedFps;
  return {
    fps: capped ? maxAllowedFps : reqFps,
    capped: capped,
    maxAllowedFps: maxAllowedFps,
    allow120Fps: allow120Fps,
    reason: capped
      ? "Host limits streaming frame rate to " + String(maxAllowedFps) + " FPS."
      : "",
  };
}

/**
 * Returns the discrete selectable bitrate steps (10..120 Mbps) clamped by host capabilities.
 */
export function getBitrateStepsKbps(
  caps?: {
    bitratesKbps?: readonly number[];
    maxBitrateKbps?: number;
    limits?: { maxBitrateKbps?: number };
  } | null
): number[] {
  const maxFromCaps =
    caps && typeof caps.maxBitrateKbps === "number" && caps.maxBitrateKbps > 0
      ? caps.maxBitrateKbps
      : caps && caps.limits && typeof caps.limits.maxBitrateKbps === "number" && caps.limits.maxBitrateKbps > 0
        ? caps.limits.maxBitrateKbps
        : 120000;

  let maxAllowed = maxFromCaps;
  if (caps && Array.isArray(caps.bitratesKbps) && caps.bitratesKbps.length > 0) {
    let capHighest = 0;
    for (let i = 0; i < caps.bitratesKbps.length; i += 1) {
      if (caps.bitratesKbps[i] > capHighest) {
        capHighest = caps.bitratesKbps[i];
      }
    }
    if (capHighest > 0) {
      maxAllowed = Math.min(maxAllowed, capHighest);
    }
  }

  const steps = SELECTABLE_BITRATES_KBPS.filter(function (b) {
    return b <= maxAllowed;
  });
  return steps.length > 0 ? steps : [SELECTABLE_BITRATES_KBPS[0]];
}

/**
 * Finds the index in `stepsKbps` closest to `bitrateKbps`.
 */
export function findNearestBitrateIndex(
  stepsKbps: readonly number[],
  bitrateKbps: number
): number {
  if (!Array.isArray(stepsKbps) || stepsKbps.length === 0) {
    return 0;
  }
  const target = positiveNumber(bitrateKbps, 30000);
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < stepsKbps.length; i += 1) {
    const dist = Math.abs(stepsKbps[i] - target);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}
