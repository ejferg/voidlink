/**
 * Shared Samsung TV Deployer Engine contracts, payload validators, and
 * diagnostic/progress helpers shared across @voidlink/core, @voidlink/tizen,
 * and @voidlink/bridge (referenced via TS/JSDoc so Windows dist/ stays zero-dep).
 *
 * Strictly pure TypeScript / ES2020 (chrome80-safe), zero DOM or Node globals.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const BOOTSTRAP_HOST_FILENAME = "bootstrap-host.json" as const;
export const BOOTSTRAP_HOST_VERSION = 1 as const;
export const BOOTSTRAP_HOST_BACKEND = "vibepollo_native" as const;

export const SAMSUNG_TV_HTTP_PORT = 8001 as const;
export const SAMSUNG_TV_SDB_PORT = 26101 as const;
export const SAMSUNG_TV_WGT_TMP_PATH =
  "/home/owner/share/tmp/sdk_tools/tmp/VoidLinkTizen.wgt" as const;
export const SAMSUNG_TV_WGT_FALLBACK_TMP_PATH = "/tmp/VoidLinkTizen.wgt" as const;

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export interface BootstrapHostPayload {
  version: 1;
  id: string;
  name: string;
  backend: "vibepollo_native";
  baseUrl: string;
  apiToken?: string;
  createdAt?: string;
}

export type SamsungDeveloperModeState = "on" | "off" | "unknown";

export interface DiscoveredSamsungTv {
  ip: string;
  modelName: string;
  friendlyName: string;
  tizenVersion?: string;
  developerMode: SamsungDeveloperModeState;
  developerIp?: string;
  sdbPortOpen: boolean;
  diagnostic?: string;
}

export type SdbDeployPhase =
  | "connecting"
  | "awaiting_tv_approval"
  | "reading_duid"
  | "signing_wgt"
  | "uploading"
  | "installing"
  | "complete"
  | "error";

export interface SdbDeployProgressEvent {
  phase: SdbDeployPhase;
  /** Progress percentage (0..100). */
  percent: number;
  message: string;
  /** Optional byte progress during the `uploading` phase. */
  bytesSent?: number;
  totalBytes?: number;
  /** Optional Samsung TV IPv4 address. */
  tvIp?: string;
  /** Optional Samsung TV DUID once read. */
  duid?: string;
  /** Optional structured error code when `phase === "error"`. */
  errorCode?: string;
}

export interface SamsungTvDiagnosticInput {
  ip: string;
  developerMode: SamsungDeveloperModeState;
  developerIp?: string;
  sdbPortOpen: boolean;
  hostLanIps?: readonly string[];
}

// ---------------------------------------------------------------------------
// Pure Validators & Helpers (ES2020 / Chrome 80 safe)
// ---------------------------------------------------------------------------

function isValidHttpBaseUrl(raw: string): boolean {
  if (!/^https?:\/\//i.test(raw)) {
    return false;
  }
  const withoutScheme = raw.replace(/^https?:\/\//i, "");
  if (!withoutScheme || /\s/.test(withoutScheme)) {
    return false;
  }
  // Must have a non-empty authority/host before any slash, query, or fragment.
  const hostPart = withoutScheme.split(/[/?#]/)[0];
  return Boolean(hostPart && hostPart.length > 0 && hostPart.indexOf("@") === -1);
}

/**
 * Strictly validates and normalizes an untrusted `bootstrap-host.json` payload.
 * Returns a clean `BootstrapHostPayload` or `null` if invalid (never throws).
 */
export function validateBootstrapHostPayload(raw: unknown): BootstrapHostPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.version !== BOOTSTRAP_HOST_VERSION) {
    return null;
  }
  if (obj.backend !== BOOTSTRAP_HOST_BACKEND) {
    return null;
  }
  if (typeof obj.id !== "string" || typeof obj.name !== "string" || typeof obj.baseUrl !== "string") {
    return null;
  }

  const id = obj.id.trim();
  const name = obj.name.trim().slice(0, 96);
  const baseUrl = obj.baseUrl.trim().replace(/\/+$/, "");
  if (!id || id.length > 128 || !name || !baseUrl || !isValidHttpBaseUrl(baseUrl)) {
    return null;
  }

  const result: BootstrapHostPayload = {
    version: BOOTSTRAP_HOST_VERSION,
    id: id,
    name: name,
    backend: BOOTSTRAP_HOST_BACKEND,
    baseUrl: baseUrl,
  };

  if (obj.apiToken !== undefined && obj.apiToken !== null) {
    if (typeof obj.apiToken !== "string") {
      return null;
    }
    const trimmedToken = obj.apiToken.trim();
    if (trimmedToken) {
      result.apiToken = trimmedToken;
    }
  }

  if (obj.createdAt !== undefined && obj.createdAt !== null) {
    if (typeof obj.createdAt !== "string") {
      return null;
    }
    const trimmedCreatedAt = obj.createdAt.trim();
    if (trimmedCreatedAt) {
      result.createdAt = trimmedCreatedAt;
    }
  }

  return result;
}

/**
 * Constructs and validates a `BootstrapHostPayload` suitable for embedding in
 * a signed `.wgt` archive as `bootstrap-host.json`. Throws if invalid.
 */
export function createBootstrapHostPayload(input: {
  id: string;
  name: string;
  baseUrl: string;
  apiToken?: string;
  createdAt?: string;
}): BootstrapHostPayload {
  const validated = validateBootstrapHostPayload({
    version: BOOTSTRAP_HOST_VERSION,
    backend: BOOTSTRAP_HOST_BACKEND,
    id: input.id,
    name: input.name,
    baseUrl: input.baseUrl,
    apiToken: input.apiToken,
    createdAt: input.createdAt || new Date().toISOString(),
  });
  if (!validated) {
    throw new Error("Invalid bootstrap-host.json payload: requires non-empty id, name, and http(s) baseUrl.");
  }
  return validated;
}

/**
 * Computes an actionable diagnostic message for a discovered Samsung TV when
 * Developer Mode is disabled, pointed at a different PC IP, or pending a cold reboot.
 * Returns `undefined` when the TV is ready for SDB deployment.
 */
export function diagnoseSamsungTv(input: SamsungTvDiagnosticInput): string | undefined {
  const devIp = typeof input.developerIp === "string" ? input.developerIp.trim() : "";
  const hostIps = Array.isArray(input.hostLanIps)
    ? input.hostLanIps.filter(function (ip) {
        return typeof ip === "string" && ip.trim().length > 0;
      })
    : [];

  if (input.developerMode === "off") {
    return (
      "Developer Mode is OFF on this TV. Open Apps, enter 12345 on your remote, " +
      "enable Developer Mode, set Host PC IP, and cold-reboot the TV."
    );
  }

  if (
    input.developerMode === "on" &&
    devIp &&
    devIp !== "0.0.0.0" &&
    hostIps.length > 0 &&
    hostIps.indexOf(devIp) === -1
  ) {
    return (
      "TV Developer Host IP is set to " +
      devIp +
      ", which does not match this PC (" +
      hostIps.join(", ") +
      "). Update Host PC IP in TV Developer Mode and cold-reboot the TV."
    );
  }

  if (!input.sdbPortOpen) {
    if (input.developerMode === "on") {
      return (
        "TV Developer Mode is ON, but SDB port 26101 is closed. " +
        "Hold the TV power button for 5 seconds (or unplug for 10 seconds) to cold-reboot the TV."
      );
    }
    return (
      "SDB port 26101 is closed on " +
      input.ip +
      ". Enable Developer Mode with this PC's IP and cold-reboot the TV."
    );
  }

  return undefined;
}

/**
 * Builds a normalized `SdbDeployProgressEvent` with percentage clamped to `0..100`.
 */
export function createDeployProgressEvent(
  phase: SdbDeployPhase,
  percent: number,
  message: string,
  extra?: Partial<Omit<SdbDeployProgressEvent, "phase" | "percent" | "message">>
): SdbDeployProgressEvent {
  const clamped =
    typeof percent === "number" && isFinite(percent)
      ? Math.min(100, Math.max(0, Math.round(percent)))
      : 0;
  return Object.assign(
    {
      phase: phase,
      percent: clamped,
      message: String(message || ""),
    },
    extra || {}
  );
}
