/**
 * RFC 8628-inspired QR / 4-digit PIN device pairing request & response schemas
 * for upcoming `/vibepollo-bridge/pair/*` flows between TV clients and the
 * Vibepollo LAN bridge.
 */

export const PAIRING_ENDPOINTS = {
  START: "/vibepollo-bridge/pair/start",
  POLL: "/vibepollo-bridge/pair/poll",
  APPROVE: "/vibepollo-bridge/pair/approve",
  CANCEL: "/vibepollo-bridge/pair/cancel",
} as const;

export type PairingStatus = "pending" | "approved" | "denied" | "expired";

export interface PairingStartRequest {
  /** Human-readable client label shown on the approving host (e.g. "Living Room TV"). */
  clientName: string;
  /** Client platform identifier (e.g. "tizen", "web"). */
  platform: string;
  /** Optional scopes requested for the issued Vibepollo API token. */
  requestedScopes?: string[];
}

export interface PairingStartResponse {
  /** Opaque polling identifier held exclusively by the requesting TV client. */
  deviceCode: string;
  /** Short 4-digit PIN (or human-typable code) displayed on screen. */
  userCode: string;
  /** Local verification URL for manual approval or QR rendering. */
  verificationUri: string;
  /** Verification URL with `userCode` prefilled for one-tap QR scanning. */
  verificationUriComplete: string;
  /** Lifetime of the pairing request in seconds. */
  expiresIn: number;
  /** Recommended client polling interval in seconds. */
  interval: number;
}

export interface PairingPollRequest {
  deviceCode: string;
}

export interface PairingPollResponse {
  status: PairingStatus;
  /** Populated only once `status === "approved"`. */
  apiToken?: string;
  /** Hostname returned by the bridge upon approval. */
  hostname?: string;
  /** Recommended base URL for subsequent API requests. */
  baseUrl?: string;
  /** Optional machine-readable error code (e.g. "authorization_pending", "slow_down", "expired_token"). */
  error?: string;
}

export interface PairingApproveRequest {
  userCode: string;
  apiToken: string;
  approved: boolean;
}

export interface PairingApproveResponse {
  ok: boolean;
  status: PairingStatus;
  error?: string;
}
