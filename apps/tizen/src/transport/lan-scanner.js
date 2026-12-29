/**
 * Fast Concurrent LAN Bridge Discovery for VoidLink-Tizen (Chrome 85 safe)
 *
 * Subnet detection priority:
 *  1. Samsung Tizen TV `window.webapis.network.getIp()` /24 prefix (instant & exact)
 *  2. RFC1918 private IPv4 in typed Base URL input (10.x, 192.168.x, 172.16-31.x;
 *     strictly ignores Tailscale 100.64.0.0/10 and loopback 127.0.0.1)
 *  3. RFC1918 private IPv4 in `window.location.hostname`
 *  4. WebRTC host ICE candidate RFC1918 IPv4 (when not mDNS-masked)
 *
 * When on desktop `localhost` (no direct local LAN IP known), first runs a fast
 * interleaved bounded-concurrency probe across common gateway/host octets across
 * ['10.0.0', '192.168.1', '192.168.0', '10.0.1', '192.168.50', '192.168.68']
 * before sweeping full /24 subnets.
 */

import {
  BRIDGE_PING_PATH,
  COMMON_SUBNETS,
  DEFAULT_BRIDGE_PORT,
  buildCandidateSubnetsFromHints,
  buildInterleavedPriorityIps,
  extractSubnetFromString,
  isRfc1918PrivateIpv4,
} from "@voidlink/core";

export {
  COMMON_SUBNETS,
  buildInterleavedPriorityIps,
  extractSubnetFromString,
  isRfc1918PrivateIpv4,
};

const DEFAULT_PORT = DEFAULT_BRIDGE_PORT;
const DEFAULT_TIMEOUT_MS = 800;
const DEFAULT_CONCURRENCY = 24;

export function detectTizenWebApisSubnet() {
  try {
    if (
      typeof window !== "undefined" &&
      window.webapis &&
      window.webapis.network &&
      typeof window.webapis.network.getIp === "function"
    ) {
      const tvIp = window.webapis.network.getIp();
      const sub = extractSubnetFromString(tvIp);
      if (sub) return sub;
    }
  } catch (_err) {}
  return "";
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
        try { pc.close(); } catch (_err) {}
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

export function buildCandidateSubnets(typedHint, detectedSubnet, tizenSubnet) {
  const resolvedTizen = tizenSubnet !== undefined ? tizenSubnet : detectTizenWebApisSubnet();
  const pageHostname =
    typeof window !== "undefined" && window.location && window.location.hostname
      ? window.location.hostname
      : "";
  return buildCandidateSubnetsFromHints([
    resolvedTizen,
    typedHint,
    pageHostname,
    detectedSubnet,
  ]);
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
        try { controller.abort(); } catch (_err) {}
      }
      done(null);
    }, timeoutMs);

    const fetchOpts = { method: "GET", headers: { Accept: "application/json" } };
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
 * Scans LAN subnets concurrently for a running vibepollo-lan-bridge.
 * Returns the first discovered bridge `{ ip, hostname, port, baseUrl }` or `null`.
 */
export async function scanLanForVibepolloBridge(options) {
  const opts = options || {};
  const port = Number(opts.port) || DEFAULT_PORT;
  const timeoutMs = Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const concurrency = Math.max(4, Math.min(48, Number(opts.concurrency) || DEFAULT_CONCURRENCY));
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : function () {};
  const isCancelled = typeof opts.isCancelled === "function" ? opts.isCancelled : function () { return false; };

  const tizenSubnet = detectTizenWebApisSubnet();
  const typedSubnet = extractSubnetFromString(opts.typedHint || "");
  const hostSubnet =
    typeof window !== "undefined" && window.location && window.location.hostname
      ? extractSubnetFromString(window.location.hostname)
      : "";
  const webrtcSubnet =
    tizenSubnet || typedSubnet || opts.skipWebRtcDetect ? "" : await detectLocalSubnetViaWebRtc();
  if (isCancelled()) return null;

  const hasExactLocalSubnet = Boolean(tizenSubnet || typedSubnet || hostSubnet || webrtcSubnet);
  const subnets =
    Array.isArray(opts.subnets) && opts.subnets.length > 0
      ? opts.subnets
      : buildCandidateSubnets(opts.typedHint || "", webrtcSubnet, tizenSubnet);

  const alreadyProbed = {};

  // Fast interleaved pass across common subnets when running on desktop localhost
  // or when no exact TV/LAN subnet was explicitly detected.
  if (!hasExactLocalSubnet) {
    const fastIps = buildInterleavedPriorityIps(subnets);
    for (let i = 0; i < fastIps.length; i += 1) {
      alreadyProbed[fastIps[i]] = true;
    }
    onProgress("Quick-scanning 10.0.0.x & 192.168.x.x…");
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
