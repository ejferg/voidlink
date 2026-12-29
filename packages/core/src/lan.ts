/**
 * Pure, environment-agnostic RFC1918 LAN subnet helpers and LAN bridge
 * discovery contracts shared between VoidLink clients and the LAN bridge.
 */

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

// Common DHCP / static desktop host octets for fast interleaved pre-scan
export const PRIORITY_OCTETS: readonly number[] = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
  11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  21, 22, 23, 24, 25, 30, 42, 50,
  100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
  120, 128, 150, 200, 201, 202, 210, 250, 254,
];

export interface BridgePingResponse {
  vibepollo: true;
  hostname: string;
  port: number;
}

export interface DiscoveredLanBridge {
  ip: string;
  hostname: string;
  port: number;
  baseUrl: string;
}

/**
 * Strictly validates an RFC1918 private IPv4 address (10.0.0.0/8,
 * 172.16.0.0/12, 192.168.0.0/16), explicitly rejecting Tailscale CGNAT
 * (100.64.0.0/10), loopback (127.0.0.0/8), and link-local (169.254.0.0/16).
 */
export function isRfc1918PrivateIpv4(ip: string): boolean {
  const m = String(ip || "").trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  const c = Number(m[3]);
  const d = Number(m[4]);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

export function extractSubnetFromString(raw: unknown): string {
  const matches = String(raw || "").match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g);
  if (!matches) return "";
  for (let i = 0; i < matches.length; i += 1) {
    if (isRfc1918PrivateIpv4(matches[i])) {
      const parts = matches[i].split(".");
      return parts[0] + "." + parts[1] + "." + parts[2];
    }
  }
  return "";
}

/**
 * Builds an ordered, deduplicated list of candidate /24 prefixes from explicit
 * priority hints (e.g., Tizen TV IP, typed URL hint, page hostname, WebRTC ICE
 * candidate) followed by COMMON_SUBNETS.
 */
export function buildCandidateSubnetsFromHints(hints: readonly (string | undefined | null)[]): string[] {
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
