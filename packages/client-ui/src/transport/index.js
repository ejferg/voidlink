import { BACKENDS, createHostStore, normalizeHostProfile } from "./host-store.js";
import { applyBootstrapHost, loadBootstrapHostFromUrl } from "./bootstrap-host.js";
import { createCoverCache } from "./cover-cache.js";
import { createVibepolloNativeTransport } from "./vibepollo-native.js";
import { createWsGatewayTransport } from "./ws-gateway.js";
import {
  buildCandidateSubnets,
  extractSubnetFromString,
  scanLanForVibepolloBridge,
} from "./lan-scanner.js";

export {
  BACKENDS,
  applyBootstrapHost,
  buildCandidateSubnets,
  createCoverCache,
  createHostStore,
  createVibepolloNativeTransport,
  createWsGatewayTransport,
  extractSubnetFromString,
  loadBootstrapHostFromUrl,
  normalizeHostProfile,
  scanLanForVibepolloBridge,
};

/**
 * Unified transport factory:
 *  - Primary:   "vibepollo-native" (Nonary/Vibepollo REST + libwebrtc on :47990 / LAN Bridge :47991 / Vite dev proxy)
 *  - Secondary: "ws-gateway"       (tsoas Gateway v1 / OpenstreamCo Direct v2 on WS :8000)
 */
export function createTransport(hostProfile, options) {
  const norm = normalizeHostProfile(hostProfile);
  if (!norm) {
    throw new Error("Invalid host profile.");
  }
  if (norm.backend === BACKENDS.WS_GATEWAY) {
    return createWsGatewayTransport(norm, options);
  }
  return createVibepolloNativeTransport(norm, options);
}
