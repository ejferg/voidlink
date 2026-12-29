/**
 * Pure string & bitwise IPv4 / private-subnet helpers shared across VoidLink
 * clients (`apps/tizen`) and the Vibepollo LAN bridge (`apps/lan-bridge`).
 *
 * Zero Node (`node:net`) or browser DOM dependencies; strictly ES2020 / Chrome 80 safe.
 */

function parseIpv4Octets(ipv4: string): [number, number, number, number] | null {
  const match = ipv4.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) {
    return null;
  }
  const octets: number[] = [];
  for (let i = 1; i <= 4; i += 1) {
    const seg = match[i];
    // Reject leading zeros (e.g. "010" or "0177") to prevent octal-spoofing ambiguity.
    if (seg.length > 1 && seg.charAt(0) === "0") {
      return null;
    }
    const n = Number(seg);
    if (!isFinite(n) || n < 0 || n > 255) {
      return null;
    }
    octets.push(n);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function ipv4OctetsToUint32(octets: [number, number, number, number]): number {
  return (
    ((octets[0] << 24) |
      (octets[1] << 16) |
      (octets[2] << 8) |
      octets[3]) >>>
    0
  );
}

/**
 * Normalizes an IPv4 or IPv6-mapped IPv4 string into a canonical dotted-quad
 * IPv4 address (`"a.b.c.d"`):
 *  - Strips IPv6-mapped IPv4 prefixes (`::ffff:10.0.0.15` -> `"10.0.0.15"`).
 *  - Normalizes IPv6 loopback (`::1` / `0:0:0:0:0:0:0:1`) -> `"127.0.0.1"`.
 *  - Rejects malformed strings, out-of-range octets, leading-zero octets, and
 *    non-mapped IPv6 addresses with `null`.
 */
export function normalizeIpv4Address(rawIp: string): string | null {
  if (typeof rawIp !== "string") {
    return null;
  }
  let s = rawIp.trim();
  if (!s) {
    return null;
  }
  // Strip optional brackets around IPv6 literals (e.g. "[::1]").
  if (s.charAt(0) === "[" && s.charAt(s.length - 1) === "]") {
    s = s.slice(1, -1).trim();
  }
  // Strip optional IPv6 zone index (e.g. "%en0").
  const zoneIdx = s.indexOf("%");
  if (zoneIdx !== -1) {
    s = s.slice(0, zoneIdx).trim();
  }

  const lower = s.toLowerCase();
  if (lower === "::1" || lower === "0:0:0:0:0:0:0:1") {
    return "127.0.0.1";
  }

  let candidate = s;
  if (lower.indexOf("::ffff:") === 0) {
    candidate = s.slice(7);
  } else if (lower.indexOf("0:0:0:0:0:ffff:") === 0) {
    candidate = s.slice(15);
  }

  const octets = parseIpv4Octets(candidate);
  if (!octets) {
    return null;
  }
  return (
    String(octets[0]) +
    "." +
    String(octets[1]) +
    "." +
    String(octets[2]) +
    "." +
    String(octets[3])
  );
}

function normalizeToUint32(rawIp: string): number | null {
  const normalized = normalizeIpv4Address(rawIp);
  if (!normalized) {
    return null;
  }
  const octets = parseIpv4Octets(normalized);
  return octets ? ipv4OctetsToUint32(octets) : null;
}

/**
 * Returns `true` for loopback addresses (`127.0.0.0/8`, `::1`, `::ffff:127.x.x.x`).
 */
export function isLoopbackIp(rawIp: string): boolean {
  const u32 = normalizeToUint32(rawIp);
  if (u32 === null) {
    return false;
  }
  return ((u32 & 0xff000000) >>> 0) === 0x7f000000;
}

/**
 * Returns `true` strictly for RFC 1918 private LAN IPv4 addresses:
 *  - `10.0.0.0/8`
 *  - `172.16.0.0/12` (`172.16.0.0` - `172.31.255.255`)
 *  - `192.168.0.0/16`
 *
 * Explicitly rejects loopback (`127.0.0.0/8`), Tailscale CGNAT (`100.64.0.0/10`),
 * link-local (`169.254.0.0/16`), and public internet IPs.
 */
export function isRfc1918PrivateIpv4(rawIp: string): boolean {
  const u32 = normalizeToUint32(rawIp);
  if (u32 === null) {
    return false;
  }
  if (((u32 & 0xff000000) >>> 0) === 0x0a000000) {
    return true;
  }
  if (((u32 & 0xfff00000) >>> 0) === 0xac100000) {
    return true;
  }
  if (((u32 & 0xffff0000) >>> 0) === 0xc0a80000) {
    return true;
  }
  return false;
}

/**
 * Returns `true` strictly for Tailscale / RFC 6598 CGNAT addresses
 * (`100.64.0.0/10`: `100.64.0.0` - `100.127.255.255`).
 */
export function isTailscaleCgnatIpv4(rawIp: string): boolean {
  const u32 = normalizeToUint32(rawIp);
  if (u32 === null) {
    return false;
  }
  return ((u32 & 0xffc00000) >>> 0) === 0x64400000;
}

/**
 * Authorizes a remote client IP for the Vibepollo LAN bridge (`:47991`).
 * Returns `true` ONLY for loopback, RFC 1918 private LAN, or Tailscale CGNAT.
 * Explicitly rejects link-local (`169.254.0.0/16`), public IPs, and malformed input.
 */
export function isAllowedBridgeClientIp(rawIp: string): boolean {
  return (
    isLoopbackIp(rawIp) ||
    isRfc1918PrivateIpv4(rawIp) ||
    isTailscaleCgnatIpv4(rawIp)
  );
}

/**
 * Extracts the `/24` prefix from a valid IPv4 (or IPv6-mapped IPv4) address
 * (e.g. `"10.0.0.42"` -> `"10.0.0"`, `"::ffff:192.168.1.5"` -> `"192.168.1"`).
 * Returns `null` if the input is not a valid IPv4 address.
 */
export function getSubnet24Prefix(rawIp: string): string | null {
  const normalized = normalizeIpv4Address(rawIp);
  if (!normalized) {
    return null;
  }
  const lastDot = normalized.lastIndexOf(".");
  return lastDot > 0 ? normalized.slice(0, lastDot) : null;
}
