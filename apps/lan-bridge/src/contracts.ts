/**
 * Shared protocol contracts imported from @voidlink/core for the LAN bridge
 * (used by TypeScript verification and upcoming RFC 8628 pairing routes).
 */
export {
  BRIDGE_PING_PATH,
  DEFAULT_BRIDGE_PORT,
  PAIRING_ENDPOINTS,
} from "@voidlink/core";

export type {
  BridgePingResponse,
  PairingApproveRequest,
  PairingApproveResponse,
  PairingPollRequest,
  PairingPollResponse,
  PairingStartRequest,
  PairingStartResponse,
  PairingStatus,
} from "@voidlink/core";
