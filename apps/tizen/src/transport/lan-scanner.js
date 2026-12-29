/**
 * Fast Concurrent LAN Bridge Discovery for VoidLink-Tizen (Chrome 80 safe)
 *
 * Subnet detection priority:
 *  1. Samsung Tizen TV `window.webapis.network.getIp()` / `getGateway()` /24 prefix
 *  2. RFC1918 private IPv4 in typed Base URL input (10.x, 192.168.x, 172.16-31.x;
 *     strictly ignores Tailscale 100.64.0.0/10 and loopback 127.0.0.1)
 *  3. RFC1918 private IPv4 from previously saved hosts (`voidlink_tizen_hosts_v1`)
 *  4. RFC1918 private IPv4 in `window.location.hostname`
 *  5. WebRTC host ICE candidate RFC1918 IPv4 (when not mDNS-masked)
 *
 * Uses pure CORS-simple `GET` requests (`cache: "no-store"`, zero custom headers)
 * and socket-queue-safe concurrency (`16` × `1100ms`) so embedded Tizen Chromium
 * never saturates its pending TCP SYN queue.
 */

import {
  BRIDGE_PING_PATH,
  COMMON_SUBNETS,
  DEFAULT_BRIDGE_PORT,
  PRIORITY_OCTETS,
  buildCandidateSubnetsFromHints,
  buildInterleavedPriorityIps,
  extractSubnetFromString,
  isRfc1918PrivateIpv4,
} from "@voidlink/core";

export {
  COMMON_SUBNETS,
  PRIORITY_OCTETS,
  buildInterleavedPriorityIps,
  extractSubnetFromString,
  isRfc1918PrivateIpv4,
};

export const DEFAULT_PORT = DEFAULT_BRIDGE_PORT;
export const DEFAULT_TIMEOUT_MS = 1100;
export const DEFAULT_CONCURRENCY = 16;

const SAVED_HOSTS_KEY = "voidlink_tizen_hosts_v1";

/**
 * Detects the Samsung Tizen TV's active RFC1918 `/24` LAN prefix via Samsung
 * Product API (`$WEBAPIS/webapis/webapis.js` + `developer.samsung.com/privilege/network.public`).
 * Checks `webapis.network.getIp()` first, then falls back to `webapis.network.getGateway()`
 * when `getIp()` briefly returns `0.0.0.0` during link negotiation.
 */
export function detectTizenWebApisSubnet() {
  try {
    if (typeof window !== "undefined" && window.webapis && window.webapis.network) {
      const net = window.webapis.network;
      if (typeof net.getIp === "function") {
        const tvIp = net.getIp();
        const sub = extractSubnetFromString(tvIp);
        if (sub) return sub;
      }
      if (typeof net.getGateway === "function") {
        const gwIp = net.getGateway();
        const gwSub = extractSubnetFromString(gwIp);
        if (gwSub) return gwSub;
      }
    }
  } catch (_err) {}
  return "";
}

/**
 * Extracts unique RFC1918 `/24` subnet prefixes from any previously saved hosts
 * in `voidlink_tizen_hosts_v1` so returning TVs know their LAN prefix even when
 * `$WEBAPIS` is unavailable.
 */
export function detectSavedHostSubnets(storageOverride) {
  const result = [];
  try {
    const store =
      storageOverride ||
      (typeof window !== "undefined"
        ? window.MoonlightStorage || window.localStorage
        : null);
    if (!store || typeof store.getItem !== "function") {
      return result;
    }
    const raw = store.getItem(SAVED_HOSTS_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return result;
    for (let i = 0; i < parsed.length; i += 1) {
      const item = parsed[i];
      if (!item || typeof item !== "object") continue;
      const sub =
        extractSubnetFromString(item.baseUrl || "") ||
        extractSubnetFromString(item.host || "");
      if (sub && result.indexOf(sub) === -1) {
        result.push(sub);
      }
    }
  } catch (_err) {}
  return result;
}

function detectLocalSubnetViaWebRtc() {
  return new Promise(function (resolve) {
    if (typeof RTCPeerConnection !== "function") {
      resolve("");
      return;
    }
    let finished = false;
    let pc = null;
    const finish = function (subnet) {
      if (finished) return;
      finished = true;
      if (pc) {
        try {
          pc.close();
        } catch (_err) {}
      }
      resolve(subnet || "");
    };

    const timer = window.setTimeout(function () {
      finish("");
    }, 650);

    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel("lan-probe");
      pc.onicecandidate = function (ev) {
        if (!ev || !ev.candidate || !ev.candidate.candidate) return;
        const sub = extractSubnetFromString(ev.candidate.candidate);
        if (sub) {
          window.clearTimeout(timer);
          finish(sub);
        }
      };
      pc.createOffer()
        .then(function (offer) {
          return pc.setLocalDescription(offer);
        })
        .catch(function () {
          window.clearTimeout(timer);
          finish("");
        });
    } catch (_err) {
      window.clearTimeout(timer);
      finish("");
    }
  });
}

export function buildCandidateSubnets(typedHint, detectedSubnet, tizenSubnet, savedSubnets) {
  const resolvedTizen = tizenSubnet !== undefined ? tizenSubnet : detectTizenWebApisSubnet();
  const resolvedSaved = Array.isArray(savedSubnets) ? savedSubnets : detectSavedHostSubnets();
  const pageHostname =
    typeof window !== "undefined" && window.location && window.location.hostname
      ? window.location.hostname
      : "";
  const hints = [resolvedTizen, typedHint].concat(resolvedSaved, [pageHostname, detectedSubnet]);
  return buildCandidateSubnetsFromHints(hints);
}

function probeBridgeHost(ip, port, timeoutMs, isCancelled) {
  return new Promise(function (resolve) {
    if (isCancelled()) {
      resolve(null);
      return;
    }
    const url = "http://" + ip + ":" + String(port) + BRIDGE_PING_PATH;
    let controller = null;
    if (typeof AbortController === "function") {
      controller = new AbortController();
    }
    let settled = false;
    const done = function (result) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(result);
    };
    const timer = window.setTimeout(function () {
      if (controller) {
        try {
          controller.abort();
        } catch (_err) {}
      }
      done(null);
    }, timeoutMs);

    // Pure CORS-simple GET (no custom headers) so Chromium never preflights on file://
    const fetchOpts = { method: "GET", cache: "no-store" };
    if (controller) {
      fetchOpts.signal = controller.signal;
    }

    fetch(url, fetchOpts)
      .then(function (res) {
        if (!res || !res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        if (data && data.vibepollo === true) {
          const foundPort = Number(data.port) || port;
          const hostLabel =
            typeof data.hostname === "string" && data.hostname.trim()
              ? data.hostname.trim()
              : "Vibepollo PC";
          done({
            ip: ip,
            hostname: hostLabel,
            port: foundPort,
            baseUrl: "http://" + ip + ":" + String(foundPort),
          });
        } else {
          done(null);
        }
      })
      .catch(function () {
        done(null);
      });
  });
}

async function runBoundedProbe(ips, port, timeoutMs, concurrency, isCancelled, onStep) {
  let cursor = 0;
  let scanned = 0;
  let found = null;

  const worker = async function () {
    while (!found && !isCancelled() && cursor < ips.length) {
      const ip = ips[cursor];
      cursor += 1;
      const hit = await probeBridgeHost(ip, port, timeoutMs, isCancelled);
      scanned += 1;
      if (hit && !found) {
        found = hit;
        return;
      }
      if (onStep && (scanned % 16 === 0 || scanned === ips.length)) {
        onStep(scanned, ips.length);
      }
    }
  };

  const workers = [];
  for (let w = 0; w < concurrency; w += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return found;
}

/**
 * Scans LAN subnets concurrently for a running VoidLink Vibepollo Bridge.
 * Returns the first discovered bridge `{ ip, hostname, port, baseUrl }` or `null`.
 */
export async function scanLanForVibepolloBridge(options) {
  const opts = options || {};
  const port = Number(opts.port) || DEFAULT_PORT;
  const timeoutMs = Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const concurrency = Math.max(4, Math.min(32, Number(opts.concurrency) || DEFAULT_CONCURRENCY));
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : function () {};
  const isCancelled =
    typeof opts.isCancelled === "function" ? opts.isCancelled : function () { return false; };

  const tizenSubnet = detectTizenWebApisSubnet();
  const typedSubnet = extractSubnetFromString(opts.typedHint || "");
  const savedSubnets = detectSavedHostSubnets();
  const hostSubnet =
    typeof window !== "undefined" && window.location && window.location.hostname
      ? extractSubnetFromString(window.location.hostname)
      : "";
  const webrtcSubnet =
    tizenSubnet || typedSubnet || savedSubnets.length > 0 || opts.skipWebRtcDetect
      ? ""
      : await detectLocalSubnetViaWebRtc();
  if (isCancelled()) return null;

  const hasExactLocalSubnet = Boolean(
    tizenSubnet || typedSubnet || savedSubnets.length > 0 || hostSubnet || webrtcSubnet
  );
  const subnets =
    Array.isArray(opts.subnets) && opts.subnets.length > 0
      ? opts.subnets
      : buildCandidateSubnets(opts.typedHint || "", webrtcSubnet, tizenSubnet, savedSubnets);

  const alreadyProbed = {};

  // Always sweep priority octets first on the primary subnet(s) so common DHCP
  // leases (2..64 including .40, 100..130, etc.) match in <350ms without
  // saturating Chromium's TCP SYN queue.
  const prioritySubnets = hasExactLocalSubnet ? [subnets[0]] : subnets;
  const fastIps = buildInterleavedPriorityIps(prioritySubnets);
  for (let i = 0; i < fastIps.length; i += 1) {
    alreadyProbed[fastIps[i]] = true;
  }
  onProgress(
    hasExactLocalSubnet
      ? "Quick-scanning " + prioritySubnets[0] + ".x…"
      : "Quick-scanning 10.0.0.x & 192.168.x.x…"
  );
  const quickHit = await runBoundedProbe(
    fastIps,
    port,
    timeoutMs,
    concurrency,
    isCancelled,
    function (done, total) {
      onProgress("Quick-scanning LAN (" + String(done) + "/" + String(total) + ")…");
    }
  );
  if (quickHit || isCancelled()) {
    return quickHit;
  }

  for (let s = 0; s < subnets.length; s += 1) {
    if (isCancelled()) return null;
    const prefix = subnets[s];
    const ips = [];
    for (let host = 1; host <= 254; host += 1) {
      const ip = prefix + "." + String(host);
      if (!alreadyProbed[ip]) {
        ips.push(ip);
      }
    }
    if (ips.length === 0) continue;

    onProgress("Scanning " + prefix + ".x (0/" + String(ips.length) + ")…");
    const hit = await runBoundedProbe(
      ips,
      port,
      timeoutMs,
      concurrency,
      isCancelled,
      function (done, total) {
        onProgress("Scanning " + prefix + ".x (" + String(done) + "/" + String(total) + ")…");
      }
    );
    if (hit) {
      return hit;
    }
  }

  return null;
}
