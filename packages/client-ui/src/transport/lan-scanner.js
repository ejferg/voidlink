/**
 * Fast Concurrent LAN Bridge Discovery for VoidLink-Tizen (Chrome 80 safe)
 *
 * Verified local subnet detection priority:
 *  1. Samsung Tizen TV `window.webapis.network.getIp()` -> `getGateway()` (handles dual-stack IPv6)
 *  2. Async Tizen `tizen.systeminfo.getPropertyValue("WIFI_NETWORK" | "ETHERNET_NETWORK")` (400ms guard)
 *  3. RFC1918 private IPv4 in `window.location.hostname`
 *  4. WebRTC host ICE candidate RFC1918 IPv4 (when not mDNS-masked)
 *
 * Stale `typedHint` (e.g. a previously typed `192.168.1.100`) is intentionally
 * NOT treated as a verified local subnet: when no verified local subnet is
 * detected, we ALWAYS run an interleaved priority-octet sweep across all
 * candidate subnets FIRST so `10.0.0.40` is discovered on a clean socket pool
 * before any 254-host `/24` sweep runs.
 *
 * Uses pure CORS-simple `GET` (`{ method: "GET", signal }`), socket-safe
 * `DEFAULT_CONCURRENCY = 10`, `DEFAULT_TIMEOUT_MS = 1200`, and a `180ms`
 * breather delay between full `/24` sweeps so Tizen Chromium's outbound
 * `SYN_SENT` kernel socket queue never saturates.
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
export const DEFAULT_TIMEOUT_MS = 1200;
export const DEFAULT_CONCURRENCY = 10;
export const INTER_SUBNET_BREATHER_MS = 180;

const SAVED_HOSTS_KEY = "voidlink_tizen_hosts_v1";

function delayMs(ms) {
  return new Promise(function (resolve) {
    if (!ms || ms <= 0) {
      resolve();
      return;
    }
    const setTimer =
      typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
    setTimer(resolve, ms);
  });
}

/**
 * Detects the Samsung Tizen TV's active RFC1918 `/24` LAN prefix via Samsung
 * Product API (`$WEBAPIS/webapis/webapis.js` + `developer.samsung.com/privilege/network.public`).
 * Checks `webapis.network.getIp()` first, then falls back to `webapis.network.getGateway()`
 * (which often returns IPv4 `10.0.0.1` even on dual-stack IPv6 routers where `getIp()`
 * returns an IPv6 address or `0.0.0.0`).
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
 * Async fallback querying Tizen `tizen.systeminfo.getPropertyValue` for
 * `WIFI_NETWORK` and `ETHERNET_NETWORK` (`ipAddress`) with a strict 400ms
 * timeout guard. Safe no-op when `tizen.systeminfo` is unavailable or denied.
 */
export function detectTizenSystemInfoSubnet(timeoutMs) {
  const limitMs = typeof timeoutMs === "number" && timeoutMs > 0 ? timeoutMs : 400;
  return new Promise(function (resolve) {
    let sysInfo = null;
    try {
      if (typeof window !== "undefined" && window.tizen && window.tizen.systeminfo) {
        sysInfo = window.tizen.systeminfo;
      } else if (typeof tizen !== "undefined" && tizen && tizen.systeminfo) {
        sysInfo = tizen.systeminfo;
      }
    } catch (_err) {
      sysInfo = null;
    }
    if (!sysInfo || typeof sysInfo.getPropertyValue !== "function") {
      resolve("");
      return;
    }

    const props = ["ETHERNET_NETWORK", "WIFI_NETWORK"];
    let remaining = props.length;
    let settled = false;
    const setTimer =
      typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
    const clearTimer =
      typeof window !== "undefined" && typeof window.clearTimeout === "function"
        ? window.clearTimeout
        : clearTimeout;

    const finish = function (subnet) {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      resolve(subnet || "");
    };

    const timer = setTimer(function () {
      finish("");
    }, limitMs);

    const onOneDone = function (subnet) {
      if (subnet) {
        finish(subnet);
        return;
      }
      remaining -= 1;
      if (remaining <= 0) {
        finish("");
      }
    };

    for (let i = 0; i < props.length; i += 1) {
      try {
        sysInfo.getPropertyValue(
          props[i],
          function (info) {
            const sub =
              extractSubnetFromString(info && info.ipAddress) ||
              extractSubnetFromString(info && info.gateway);
            onOneDone(sub);
          },
          function () {
            onOneDone("");
          }
        );
      } catch (_err) {
        onOneDone("");
      }
    }
  });
}

/**
 * Extracts unique RFC1918 `/24` subnet prefixes from any previously saved hosts
 * in `voidlink_tizen_hosts_v1`.
 */
export function detectSavedHostSubnets(storageOverride, storageKeyOverride) {
  const result = [];
  const key =
    typeof storageKeyOverride === "string" && storageKeyOverride.trim()
      ? storageKeyOverride.trim()
      : SAVED_HOSTS_KEY;
  try {
    const store =
      storageOverride ||
      (typeof window !== "undefined"
        ? window.MoonlightStorage || window.localStorage
        : null);
    if (!store || typeof store.getItem !== "function") {
      return result;
    }
    const raw = store.getItem(key);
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
    const setTimer =
      typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
    const clearTimer =
      typeof window !== "undefined" && typeof window.clearTimeout === "function"
        ? window.clearTimeout
        : clearTimeout;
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

    const timer = setTimer(function () {
      finish("");
    }, 650);

    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      pc.createDataChannel("lan-probe");
      pc.onicecandidate = function (ev) {
        if (!ev || !ev.candidate || !ev.candidate.candidate) return;
        const sub = extractSubnetFromString(ev.candidate.candidate);
        if (sub) {
          clearTimer(timer);
          finish(sub);
        }
      };
      pc.createOffer()
        .then(function (offer) {
          return pc.setLocalDescription(offer);
        })
        .catch(function () {
          clearTimer(timer);
          finish("");
        });
    } catch (_err) {
      clearTimer(timer);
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
    const setTimer =
      typeof window !== "undefined" && typeof window.setTimeout === "function"
        ? window.setTimeout
        : setTimeout;
    const clearTimer =
      typeof window !== "undefined" && typeof window.clearTimeout === "function"
        ? window.clearTimeout
        : clearTimeout;
    let settled = false;
    const done = function (result) {
      if (settled) return;
      settled = true;
      clearTimer(timer);
      resolve(result);
    };
    const timer = setTimer(function () {
      if (controller) {
        try {
          controller.abort();
        } catch (_err) {}
      }
      done(null);
    }, timeoutMs);

    // Pure CORS-simple GET (zero custom headers) to avoid extra allocation/preflight on file://
    const fetchOpts = { method: "GET" };
    if (controller) {
      fetchOpts.signal = controller.signal;
    }

    fetch(url, fetchOpts)
      .then(function (res) {
        if (!res || !res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        const isBridge = Boolean(
          data &&
            (data.bridge === "ok" ||
              data.vibepollo === true ||
              (data.vibepollo && typeof data.vibepollo === "object"))
        );
        if (isBridge) {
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
      if (onStep && (scanned % 10 === 0 || scanned === ips.length)) {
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

function normalizePlatformSubnet(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const fromFull = extractSubnetFromString(s);
  if (fromFull) return fromFull;
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(s) && isRfc1918PrivateIpv4(s + ".1")) {
    return s;
  }
  return "";
}

/**
 * Scans LAN subnets concurrently for a running VoidLink Vibepollo Bridge.
 * Returns the first discovered bridge `{ ip, hostname, port, baseUrl }` or `null`.
 */
export async function scanLanForVibepolloBridge(options) {
  const opts = options || {};
  const port = Number(opts.port) || DEFAULT_PORT;
  const timeoutMs = Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS;
  const concurrency = Math.max(4, Math.min(24, Number(opts.concurrency) || DEFAULT_CONCURRENCY));
  const breatherMs =
    typeof opts.breatherMs === "number" && opts.breatherMs >= 0
      ? opts.breatherMs
      : INTER_SUBNET_BREATHER_MS;
  const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : function () {};
  const isCancelled =
    typeof opts.isCancelled === "function" ? opts.isCancelled : function () { return false; };

  const detectSyncFn =
    typeof opts.detectPlatformSubnetSync === "function"
      ? opts.detectPlatformSubnetSync
      : detectTizenWebApisSubnet;
  const detectAsyncFn =
    typeof opts.detectPlatformSubnetAsync === "function"
      ? opts.detectPlatformSubnetAsync
      : detectTizenSystemInfoSubnet;

  let platformSubnet = "";
  try {
    platformSubnet = normalizePlatformSubnet(detectSyncFn());
  } catch (_err) {
    platformSubnet = "";
  }
  if (!platformSubnet && !opts.skipSystemInfoDetect) {
    try {
      platformSubnet = normalizePlatformSubnet(await detectAsyncFn(400));
    } catch (_err) {
      platformSubnet = "";
    }
  }
  if (isCancelled()) return null;

  const savedSubnets = detectSavedHostSubnets(opts.storage, opts.savedHostsKey);
  const hostSubnet =
    typeof window !== "undefined" && window.location && window.location.hostname
      ? extractSubnetFromString(window.location.hostname)
      : "";
  const webrtcSubnet =
    platformSubnet || hostSubnet || opts.skipWebRtcDetect
      ? ""
      : await detectLocalSubnetViaWebRtc();
  if (isCancelled()) return null;

  // IMPORTANT: Do NOT include stale `typedHint` (or saved hosts) in `hasVerifiedLocalSubnet`!
  // If we lack a verified local subnet from platform/hostname/WebRTC, we MUST interleave
  // priority octets across all candidate subnets FIRST so a stale `192.168.1.100` in the
  // input field never exhausts Chromium's TCP SYN queue before `10.0.0.40` is probed.
  const hasVerifiedLocalSubnet = Boolean(platformSubnet || hostSubnet || webrtcSubnet);
  const subnets =
    Array.isArray(opts.subnets) && opts.subnets.length > 0
      ? opts.subnets
      : buildCandidateSubnets(opts.typedHint || "", webrtcSubnet, platformSubnet, savedSubnets);

  const alreadyProbed = {};

  // Phase 1: Interleaved priority-octet pass on verified local subnet OR all candidate subnets
  const prioritySubnets = hasVerifiedLocalSubnet ? [subnets[0]] : subnets;
  const fastIps = buildInterleavedPriorityIps(prioritySubnets);
  for (let i = 0; i < fastIps.length; i += 1) {
    alreadyProbed[fastIps[i]] = true;
  }
  onProgress(
    hasVerifiedLocalSubnet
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

  // Phase 2: Full /24 fallback sweeps with a 180ms breather delay between subnets
  // so kernel half-open TCP SYN_SENT sockets drain cleanly.
  for (let s = 0; s < subnets.length; s += 1) {
    if (isCancelled()) return null;
    if (breatherMs > 0) {
      await delayMs(breatherMs);
      if (isCancelled()) return null;
    }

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
