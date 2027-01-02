/**
 * Core environment-agnostic domain types and resolution helpers shared across
 * Cynthia clients (Tizen, webOS, Web, Android) and the Vibepollo LAN bridge.
 */

export type HostBackend = "vibepollo-native" | "ws-gateway";

export type VideoCodec = "h264" | "hevc" | "av1";

export type VideoResolutionId =
  | "1280x720"
  | "1920x1080"
  | "2560x1440"
  | "3840x2160";

export type VideoResolutionAlias =
  | VideoResolutionId
  | "720p"
  | "1080p"
  | "1440p"
  | "2k"
  | "4k"
  | "2160p";

export type VideoPacingMode = "latency" | "balanced" | "smoothness";

export type HudMode = "off" | "compact" | "detailed";

export type StickMouseCurve = "linear" | "balanced" | "precision";

export type EmulatedControllerType = "xbox360" | "dualshock4";

export type AudioChannelCount = 2 | 6 | 8;

export interface VideoResolutionSpec {
  readonly id: VideoResolutionId;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly recommendedBitrateKbps: number;
}

export interface ParsedResolution {
  width: number;
  height: number;
  label: string;
}

export const RESOLUTION_PRESETS: Record<VideoResolutionId, VideoResolutionSpec> = {
  "1280x720": {
    id: "1280x720",
    width: 1280,
    height: 720,
    label: "720p",
    recommendedBitrateKbps: 15000,
  },
  "1920x1080": {
    id: "1920x1080",
    width: 1920,
    height: 1080,
    label: "1080p",
    recommendedBitrateKbps: 30000,
  },
  "2560x1440": {
    id: "2560x1440",
    width: 2560,
    height: 1440,
    label: "1440p (2K)",
    recommendedBitrateKbps: 40000,
  },
  "3840x2160": {
    id: "3840x2160",
    width: 3840,
    height: 2160,
    label: "4K",
    recommendedBitrateKbps: 65000,
  },
};

export const RESOLUTION_ORDER: readonly VideoResolutionId[] = [
  "1280x720",
  "1920x1080",
  "2560x1440",
  "3840x2160",
];

/**
 * Normalizes a persisted or user-supplied resolution string (including aliases
 * like "1440p", "2k", "4k", "2160p", or custom "WxH") without resetting valid
 * saved configurations.
 */
export function normalizeResolutionValue(raw: unknown): string {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "720p" || s === "1280x720") return "1280x720";
  if (s === "1080p" || s === "1920x1080") return "1920x1080";
  if (s === "1440p" || s === "2k" || s === "2560x1440") return "2560x1440";
  if (s === "4k" || s === "2160p" || s === "3840x2160") return "3840x2160";
  const match = s.match(/^(\d{3,4})x(\d{3,4})$/);
  if (match) {
    return match[1] + "x" + match[2];
  }
  return "1920x1080";
}

export function parseResolution(resStr: unknown): ParsedResolution {
  const normalized = normalizeResolutionValue(resStr);
  const preset = (RESOLUTION_PRESETS as Record<string, VideoResolutionSpec | undefined>)[normalized];
  if (preset) {
    return {
      width: preset.width,
      height: preset.height,
      label: preset.label,
    };
  }
  const parts = normalized.split("x");
  return {
    width: Number(parts[0]) || 1920,
    height: Number(parts[1]) || 1080,
    label: normalized,
  };
}

export interface HostProfile {
  id: string;
  name: string;
  backend: HostBackend;
  baseUrl?: string;
  apiToken?: string;
  host?: string;
  port?: number;
  clientId?: string;
  clientSecret?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface RemoteApp {
  id: string | number;
  uuid?: string;
  title: string;
  running?: boolean;
  remoteSession?: "input" | "monitor" | string;
  virtualDisplay?: boolean;
  imagePath?: string;
}

export interface StreamConfig {
  width: number;
  height: number;
  fps: number;
  codec: VideoCodec;
  hdr: boolean;
  bitrateKbps: number;
  videoPacingMode: VideoPacingMode;
  queueLimitMs: number;
  audioChannels: AudioChannelCount;
  playAudioOnPc: boolean;
  resume?: boolean;
  forceLaunch?: boolean;
}

export interface StreamPreferences {
  resolution: string;
  fps: number;
  codec: VideoCodec;
  hdr: boolean;
  bitrateKbps: number;
  bitrateManual: boolean;
  videoPacingMode: VideoPacingMode;
  queueLimitMs: number;
  hudMode: HudMode;
  radialMenuDelayMs: number;
  stickDeadzonePct: number;
  stickMouseSpeed: number;
  stickMouseCurve: StickMouseCurve;
  multiController: boolean;
  emulatedController: EmulatedControllerType;
  streamVolume: number;
  audioChannels: AudioChannelCount;
  showGamepadOverlay: boolean;
  playAudioOnPc: boolean;
}

export interface VideoModeCapability {
  width: number;
  height: number;
  fps: number;
  frameRates: number[];
  codecs: VideoCodec[];
  hdrCodecs: VideoCodec[];
  defaultCodec: VideoCodec;
  defaultBitrateKbps: number;
  hdrSupported: boolean;
}

export interface HostCapabilities {
  backend: HostBackend;
  enabled: boolean;
  videoModes: VideoModeCapability[];
  bitratesKbps: number[];
  maxFps: number;
  maxBitrateKbps: number;
}
