/**
 * Shared protocol contracts imported from @voidlink/core for the LAN bridge
 * (used by TypeScript verification and RFC 8628 pairing routes).
 */
export {
  BRIDGE_PING_PATH,
  DEFAULT_BRIDGE_PORT,
  PAIR_APPROVE_PATH,
  PAIR_MAX_PIN_ATTEMPTS,
  PAIR_PAGE_PATH,
  PAIR_PIN_LENGTH,
  PAIR_POLL_INTERVAL_MS,
  PAIR_POLL_PATH,
  PAIR_START_PATH,
  PAIR_TTL_SECONDS,
  buildPairUrls,
  getSubnet24Prefix,
  isAllowedBridgeClientIp,
  isLoopbackIp,
  isRfc1918PrivateIpv4,
  isTailscaleCgnatIpv4,
  normalizeIpv4Address,
  normalizePairPin,
} from "@voidlink/core";

export type {
  BridgePingResponse,
  PairApproveCredentialsRequest,
  PairApproveErrorCode,
  PairApproveRequest,
  PairApproveResponse,
  PairApproveSavedRequest,
  PairApproveTokenRequest,
  PairClientPlatform,
  PairPollRequest,
  PairPollResponse,
  PairStartRequest,
  PairStartResponse,
  PairUrls,
} from "@voidlink/core";
