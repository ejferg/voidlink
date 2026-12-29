/**
 * RFC 8628-inspired Local QR-Code + 4-Digit PIN TV Pairing contracts,
 * constants, and pure validation/URL helpers shared across @voidlink/core,
 * @voidlink/lan-bridge, and @voidlink/tizen.
 *
 * Strictly pure TypeScript / ES2020 (chrome80-safe), zero DOM or Node globals.
 */

// ---------------------------------------------------------------------------
// Endpoint Path Constants
// ---------------------------------------------------------------------------

export const PAIR_START_PATH = "/vibepollo-bridge/pair/start" as const;
export const PAIR_POLL_PATH = "/vibepollo-bridge/pair/poll" as const;
export const PAIR_APPROVE_PATH = "/vibepollo-bridge/pair/approve" as const;
export const PAIR_PAGE_PATH = "/pair" as const;

// ---------------------------------------------------------------------------
// Timing & Security Constants
// ---------------------------------------------------------------------------

/** Pairing session lifetime in seconds (5 minutes). */
export const PAIR_TTL_SECONDS = 300 as const;

/** Client polling interval in milliseconds (2 seconds). */
export const PAIR_POLL_INTERVAL_MS = 2000 as const;

/** Required number of ASCII digits in a human-entered pairing PIN. */
export const PAIR_PIN_LENGTH = 4 as const;

/** Maximum failed PIN verification attempts before session lockout. */
export const PAIR_MAX_PIN_ATTEMPTS = 5 as const;

// ---------------------------------------------------------------------------
// Request & Response Schemas
// ---------------------------------------------------------------------------

export type PairClientPlatform = "tizen" | "android-tv" | "android" | "web";

export interface PairStartRequest {
  /** Human-readable device label shown on the approving phone/PC (e.g. "Living Room TV"). */
  deviceName?: string;
  /** Client platform identifier. */
  clientPlatform?: PairClientPlatform;
}

export interface PairStartResponse {
  /**
   * 256-bit high-entropy secret held exclusively by the requesting TV for
   * polling — never displayed on screen or embedded in QR/verification URLs.
   */
  deviceCode: string;
  /** 4-digit human-readable pairing PIN ("0000"-"9999"). */
  pin: string;
  /** Session lifetime in seconds. */
  expiresIn: number;
  /** Recommended client poll interval in milliseconds. */
  pollIntervalMs: number;
  /** Hostname reported by the LAN bridge PC. */
  hostName: string;
  /** Base mobile approval page URL (e.g. "http://10.0.0.15:47991/pair"). */
  verificationUrl: string;
  /** Approval URL with PIN prefilled for QR scanning (e.g. "http://10.0.0.15:47991/pair?pin=1234"). */
  verificationUrlComplete: string;
  /** Optional hint indicating the bridge has a pre-saved host token for one-tap approval. */
  hasSavedHostToken?: boolean;
}

export interface PairPollRequest {
  deviceCode: string;
}

export type PairPollResponse =
  | {
      status: "pending";
      expiresIn: number;
    }
  | {
      status: "approved";
      token: string;
      hostName: string;
    }
  | {
      status: "expired";
    }
  | {
      status: "locked";
    };

export interface PairApproveTokenRequest {
  pin: string;
  mode: "token";
  token: string;
}

export interface PairApproveCredentialsRequest {
  pin: string;
  mode: "credentials";
  username: string;
  password: string;
}

export interface PairApproveSavedRequest {
  pin: string;
  mode: "saved";
}

export type PairApproveRequest =
  | PairApproveTokenRequest
  | PairApproveCredentialsRequest
  | PairApproveSavedRequest;

export type PairApproveErrorCode =
  | "INVALID_PIN"
  | "EXPIRED"
  | "LOCKED"
  | "AUTH_FAILED"
  | "FORBIDDEN_NETWORK";

export type PairApproveResponse =
  | {
      ok: true;
      deviceName?: string;
      hostName: string;
    }
  | {
      ok: false;
      error: string;
      errorCode: PairApproveErrorCode;
      attemptsRemaining?: number;
    };

export interface PairUrls {
  verificationUrl: string;
  verificationUrlComplete: string;
}

// ---------------------------------------------------------------------------
// Pure Validation & URL Helpers (Chrome 80 safe)
// ---------------------------------------------------------------------------

/**
 * Normalizes a user-entered pairing PIN by stripping spaces and dashes and
 * strictly validating exact 4 ASCII digits (`/^\d{4}$/`). Returns `null` if invalid.
 */
export function normalizePairPin(input: string): string | null {
  if (typeof input !== "string") {
    return null;
  }
  const cleaned = input.replace(/[\s-]+/g, "");
  if (!/^\d{4}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Builds the base and PIN-prefilled mobile approval URLs from a bridge base URL
 * (e.g. `"http://10.0.0.15:47991"` + `"1234"`).
 */
export function buildPairUrls(bridgeBaseUrl: string, pin: string): PairUrls {
  const base = String(bridgeBaseUrl || "").trim().replace(/\/+$/, "");
  const verificationUrl = base + PAIR_PAGE_PATH;
  const normalizedPin = normalizePairPin(pin);
  const queryPin =
    normalizedPin !== null
      ? normalizedPin
      : encodeURIComponent(String(pin || "").trim());
  const verificationUrlComplete = queryPin
    ? verificationUrl + "?pin=" + queryPin
    : verificationUrl;
  return {
    verificationUrl: verificationUrl,
    verificationUrlComplete: verificationUrlComplete,
  };
}
