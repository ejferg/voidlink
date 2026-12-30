/**
 * Pure, environment-agnostic LAN bridge discovery constants and subnet sweep
 * helpers shared between VoidLink clients and the LAN bridge.
 */

import { getSubnet24Prefix, isRfc1918PrivateIpv4 } from "./network.js";

export const DEFAULT_BRIDGE_PORT = 47991;
export const BRIDGE_PING_PATH = "/vibepollo-bridge/ping";

export const COMMON_SUBNETS: readonly string[] = [
  "10.0.0",
  "192.168.1",
  "192.168.0",
  "10.0.1",
  "192.168.50",
  "192.168.68",
];

// Standard home router DHCP pools (Xfinity/Comcast 10.0.0.1..254, Asus, Netgear,
// UniFi, etc.): contiguous 1..64 (including .40), plus common high DHCP octets.
export const PRIORITY_OCTETS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
  31, 32, 33, 34, 35, 36, 37, 38, 39, 40,
  41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
  51, 52, 53, 54, 55, 56, 57, 58, 59, 60,
  61, 62, 63, 64,
  100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
  115, 120, 128, 150,
  200, 201, 202, 210, 250, 254,
];

export interface BridgeVibepolloHealth {
  reachable: boolean;
  port: number;
  statusCode?: number;
  reason?: string;
}

export interface BridgePingResponse {
  bridge?: "ok";
  vibepollo: true | BridgeVibepolloHealth;
  hostname: string;
  port: number;
}

export interface DiscoveredLanBridge {
  ip: string;
  hostname: string;
  port: number;
  baseUrl: string;
}

export function extractSubnetFromString(raw: unknown): string {
  const matches = String(raw || "").match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g);
  if (!matches) return "";
  for (let i = 0; i < matches.length; i += 1) {
    if (isRfc1918PrivateIpv4(matches[i])) {
      const prefix = getSubnet24Prefix(matches[i]);
      if (prefix) return prefix;
    }
  }
  return "";
}

/**
 * Builds an ordered, deduplicated list of candidate /24 prefixes from explicit
 * priority hints (e.g., Tizen TV IP, typed URL hint, page hostname, WebRTC ICE
 * candidate) followed by COMMON_SUBNETS.
 */
export function buildCandidateSubnetsFromHints(
  hints: readonly (string | undefined | null)[]
): string[] {
  const list: string[] = [];
  const pushUnique = function (sub: string): void {
    if (sub && list.indexOf(sub) === -1) {
      list.push(sub);
    }
  };
  for (let i = 0; i < hints.length; i += 1) {
    const raw = hints[i];
    if (!raw) continue;
    const trimmed = String(raw).trim();
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(trimmed) && isRfc1918PrivateIpv4(trimmed + ".1")) {
      pushUnique(trimmed);
    } else {
      pushUnique(extractSubnetFromString(trimmed));
    }
  }
  for (let i = 0; i < COMMON_SUBNETS.length; i += 1) {
    pushUnique(COMMON_SUBNETS[i]);
  }
  return list;
}

export function buildInterleavedPriorityIps(subnets: readonly string[]): string[] {
  const ips: string[] = [];
  for (let o = 0; o < PRIORITY_OCTETS.length; o += 1) {
    const octet = PRIORITY_OCTETS[o];
    for (let s = 0; s < subnets.length; s += 1) {
      ips.push(subnets[s] + "." + String(octet));
    }
  }
  return ips;
}
