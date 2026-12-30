/**
 * Zero-Dependency Samsung TV LAN Discovery (`:8001/api/v2/`, optional SSDP
 * `M-SEARCH`, and TCP `:26101` SDB port reachability probe).
 *
 * Uses ONLY built-in Node.js modules (`node:dgram`, `node:http`, `node:net`, `node:os`).
 * Enforces strict Loopback / RFC1918 / Tailscale IP allowlisting — never probes
 * public internet addresses.
 */

import dgram from "node:dgram";
import http from "node:http";
import net from "node:net";
import os from "node:os";

/** @typedef {import("@voidlink/core").DiscoveredSamsungTv} DiscoveredSamsungTv */
/** @typedef {import("@voidlink/core").SamsungDeveloperModeState} SamsungDeveloperModeState */

export const SAMSUNG_TV_HTTP_PORT = 8001;
export const SAMSUNG_TV_SDB_PORT = 26101;
const MAX_HTTP_BODY_BYTES = 64 * 1024;
const SSDP_MULTICAST_ADDR = "239.255.255.250";
const SSDP_PORT = 1900;

// ---------------------------------------------------------------------------
// Local / Private Network Guard (Zero-Dep, mirrors @voidlink/core/network.ts)
// ---------------------------------------------------------------------------

/**
 * @param {string} rawIp
 * @returns {[number, number, number, number] | null}
 */
function parseIpv4Octets(rawIp) {
  if (typeof rawIp !== "string") return null;
  let s = rawIp.trim();
  if (!s) return null;
  if (s.toLowerCase().startsWith("::ffff:")) {
    s = s.slice(7);
  }
  const match = s.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!match) return null;
  /** @type {number[]} */
  const octets = [];
  for (let i = 1; i <= 4; i += 1) {
    const seg = match[i];
    if (seg.length > 1 && seg.charAt(0) === "0") return null;
    const n = Number(seg);
    if (!Number.isFinite(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

/**
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isPrivateOrLoopbackIpv4(rawIp) {
  const octets = parseIpv4Octets(rawIp);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale CGNAT 100.64.0.0/10
  return false;
}

/**
 * @param {string} rawIp
 * @returns {boolean}
 */
function isRfc1918Ipv4(rawIp) {
  const octets = parseIpv4Octets(rawIp);
  if (!octets) return false;
  const [a, b] = octets;
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/**
 * Enumerates local non-internal RFC1918 IPv4 addresses on this host PC.
 * @returns {string[]}
 */
export function getLocalLanIpv4Addresses() {
  const ifaces = os.networkInterfaces();
  /** @type {string[]} */
  const result = [];
  for (const entries of Object.values(ifaces)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || entry.internal) continue;
      if (entry.family !== "IPv4") continue;
      if (!isRfc1918Ipv4(entry.address)) continue;
      if (!result.includes(entry.address)) {
        result.push(entry.address);
      }
    }
  }
  return result;
}

/**
 * Computes an actionable diagnostic message for a Samsung TV when Developer Mode
 * is disabled, pointed at a different PC IP, or pending a cold reboot.
 * Mirrors `@voidlink/core`'s `diagnoseSamsungTv`.
 *
 * @param {{
 *   ip: string,
 *   developerMode: SamsungDeveloperModeState,
 *   developerIp?: string,
 *   sdbPortOpen: boolean,
 *   hostLanIps?: readonly string[],
 * }} input
 * @returns {string | undefined}
 */
export function diagnoseSamsungTv(input) {
  const devIp = typeof input.developerIp === "string" ? input.developerIp.trim() : "";
  const hostIps = Array.isArray(input.hostLanIps)
    ? input.hostLanIps.filter((ip) => typeof ip === "string" && ip.trim().length > 0)
    : [];

  if (input.developerMode === "off") {
    return (
      "Developer Mode is OFF on this TV. Open Apps, enter 12345 on your remote, " +
      "enable Developer Mode, set Host PC IP, and cold-reboot the TV."
    );
  }

  if (
    input.developerMode === "on" &&
    devIp &&
    devIp !== "0.0.0.0" &&
    hostIps.length > 0 &&
    !hostIps.includes(devIp)
  ) {
    return (
      `TV Developer Host IP is set to ${devIp}, which does not match this PC ` +
      `(${hostIps.join(", ")}). Update Host PC IP in TV Developer Mode and cold-reboot the TV.`
    );
  }

  if (!input.sdbPortOpen) {
    if (input.developerMode === "on") {
      return (
        "TV Developer Mode is ON, but SDB port 26101 is closed. " +
        "Hold the TV power button for 5 seconds (or unplug for 10 seconds) to cold-reboot the TV."
      );
    }
    return (
      `SDB port 26101 is closed on ${input.ip}. ` +
      "Enable Developer Mode with this PC's IP and cold-reboot the TV."
    );
  }

  return undefined;
}

/**
 * Normalizes Samsung `device.DeveloperMode` values (`"1"`, `"0"`, `true`, `false`, etc.).
 * @param {unknown} raw
 * @returns {SamsungDeveloperModeState}
 */
function parseDeveloperMode(raw) {
  if (raw === true || raw === 1) return "on";
  if (raw === false || raw === 0) return "off";
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (s === "1" || s === "true" || s === "on") return "on";
    if (s === "0" || s === "false" || s === "off") return "off";
  }
  return "unknown";
}

/**
 * Probes `http://<ip>:<httpPort>/api/v2/` to detect a Samsung Tizen TV and extract
 * model, friendly name, OS/Tizen version, DeveloperMode, and DeveloperIP.
 *
 * @param {string} ip
 * @param {{ httpPort?: number, timeoutMs?: number, httpRequest?: typeof http.request }} [options]
 * @returns {Promise<{
 *   ip: string,
 *   modelName: string,
 *   friendlyName: string,
 *   tizenVersion?: string,
 *   developerMode: SamsungDeveloperModeState,
 *   developerIp?: string,
 * } | null>}
 */
export function probeSamsungTvHttp(ip, options = {}) {
  const httpPort = Number(options.httpPort) || SAMSUNG_TV_HTTP_PORT;
  const timeoutMs = Math.max(150, Number(options.timeoutMs) || 900);
  const requestFn = options.httpRequest || http.request;

  if (!isPrivateOrLoopbackIpv4(ip)) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    /** @param {any} val */
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const req = requestFn(
      {
        host: ip,
        port: httpPort,
        path: "/api/v2/",
        method: "GET",
        timeout: timeoutMs,
        headers: {
          Accept: "application/json",
          Connection: "close",
        },
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          done(null);
          return;
        }
        /** @type {Buffer[]} */
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > MAX_HTTP_BODY_BYTES) {
            req.destroy();
            done(null);
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          try {
            const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (!payload || typeof payload !== "object") {
              done(null);
              return;
            }
            const device =
              payload.device && typeof payload.device === "object"
                ? payload.device
                : null;
            if (!device) {
              done(null);
              return;
            }
            const isSamsungTv =
              /samsung/i.test(String(payload.type || "")) ||
              /tizen/i.test(String(device.OS || "")) ||
              typeof device.modelName === "string" ||
              typeof device.DeveloperMode !== "undefined";
            if (!isSamsungTv) {
              done(null);
              return;
            }

            const modelName =
              typeof device.modelName === "string" && device.modelName.trim()
                ? device.modelName.trim()
                : typeof device.model === "string" && device.model.trim()
                  ? device.model.trim()
                  : "Samsung TV";
            const friendlyName =
              typeof device.name === "string" && device.name.trim()
                ? device.name.trim()
                : typeof payload.name === "string" && payload.name.trim()
                  ? payload.name.trim()
                  : modelName;
            const osLabel =
              typeof device.OS === "string" && device.OS.trim() ? device.OS.trim() : "";
            const verLabel =
              typeof device.version === "string" && device.version.trim()
                ? device.version.trim()
                : typeof payload.version === "string" && payload.version.trim()
                  ? payload.version.trim()
                  : "";
            const tizenVersion = osLabel && verLabel
              ? `${osLabel} (${verLabel})`
              : osLabel || verLabel || undefined;

            const developerMode = parseDeveloperMode(device.DeveloperMode);
            const rawDevIp =
              typeof device.DeveloperIP === "string" ? device.DeveloperIP.trim() : "";
            const developerIp =
              rawDevIp && rawDevIp !== "0.0.0.0" ? rawDevIp : undefined;

            done({
              ip,
              modelName,
              friendlyName,
              ...(tizenVersion ? { tizenVersion } : {}),
              developerMode,
              ...(developerIp ? { developerIp } : {}),
            });
          } catch (_err) {
            done(null);
          }
        });
        res.on("error", () => done(null));
      }
    );

    req.on("timeout", () => {
      req.destroy();
      done(null);
    });
    req.on("error", () => done(null));
    req.end();
  });
}

/**
 * Probes whether Samsung TV SDB TCP port (`:26101`) accepts connections on `ip`.
 *
 * @param {string} ip
 * @param {{ sdbPort?: number, timeoutMs?: number, socketFactory?: (opts: { host: string, port: number }) => any }} [options]
 * @returns {Promise<boolean>}
 */
export function probeSdbPort(ip, options = {}) {
  const sdbPort = Number(options.sdbPort) || SAMSUNG_TV_SDB_PORT;
  const timeoutMs = Math.max(150, Number(options.timeoutMs) || 650);
  const createSock = options.socketFactory || net.createConnection;

  if (!isPrivateOrLoopbackIpv4(ip)) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let settled = false;
    /** @param {boolean} open */
    const done = (open) => {
      if (settled) return;
      settled = true;
      if (typeof socket.destroy === "function") socket.destroy();
      resolve(open);
    };

    const socket = createSock({ host: ip, port: sdbPort });
    if (typeof socket.setTimeout === "function") socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/**
 * Best-effort SSDP `M-SEARCH` multicast discovery via `node:dgram` to quickly
 * locate Samsung TVs on the LAN before/alongside the `/24` HTTP sweep.
 *
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<string[]>}
 */
export function discoverSsdpSamsungIps(options = {}) {
  const timeoutMs = Math.max(200, Number(options.timeoutMs) || 850);

  return new Promise((resolve) => {
    /** @type {Set<string>} */
    const foundIps = new Set();
    let closed = false;
    /** @type {dgram.Socket | null} */
    let socket = null;

    const finish = () => {
      if (closed) return;
      closed = true;
      if (socket) {
        try {
          socket.close();
        } catch (_err) {}
      }
      resolve(Array.from(foundIps));
    };

    const timer = setTimeout(finish, timeoutMs);
    if (typeof timer.unref === "function") {
      timer.unref();
    }

    try {
      socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
      socket.on("error", () => {
        clearTimeout(timer);
        finish();
      });
      socket.on("message", (msg, rinfo) => {
        const text = msg.toString("utf8");
        if (
          /samsung|tizen|RemoteControlReceiver|dial-multiscreen/i.test(text) &&
          isRfc1918Ipv4(rinfo.address)
        ) {
          foundIps.add(rinfo.address);
        }
      });
      socket.bind(0, () => {
        if (!socket || closed) return;
        const targets = [
          "urn:samsung.com:device:RemoteControlReceiver:1",
          "urn:dial-multiscreen-org:service:dial:1",
        ];
        for (const st of targets) {
          const packet = Buffer.from(
            [
              "M-SEARCH * HTTP/1.1",
              `HOST: ${SSDP_MULTICAST_ADDR}:${SSDP_PORT}`,
              'MAN: "ssdp:discover"',
              "MX: 1",
              `ST: ${st}`,
              "",
              "",
            ].join("\r\n"),
            "utf8"
          );
          try {
            socket.send(packet, 0, packet.length, SSDP_PORT, SSDP_MULTICAST_ADDR);
          } catch (_err) {}
        }
      });
    } catch (_err) {
      clearTimeout(timer);
      finish();
    }
  });
}

/**
 * Probes a single Samsung TV IP (HTTP `:8001/api/v2/` + TCP `:26101`) and returns
 * a structured `DiscoveredSamsungTv` record (or `null` if not a Samsung TV).
 *
 * @param {string} ip
 * @param {{
 *   httpPort?: number,
 *   sdbPort?: number,
 *   httpTimeoutMs?: number,
 *   sdbTimeoutMs?: number,
 *   hostLanIps?: readonly string[],
 *   httpRequest?: typeof http.request,
 *   socketFactory?: (opts: { host: string, port: number }) => any,
 * }} [options]
 * @returns {Promise<DiscoveredSamsungTv | null>}
 */
export async function probeSamsungTv(ip, options = {}) {
  const info = await probeSamsungTvHttp(ip, {
    httpPort: options.httpPort,
    timeoutMs: options.httpTimeoutMs,
    httpRequest: options.httpRequest,
  });
  if (!info) return null;

  const sdbPortOpen = await probeSdbPort(ip, {
    sdbPort: options.sdbPort,
    timeoutMs: options.sdbTimeoutMs,
    socketFactory: options.socketFactory,
  });

  const hostLanIps = options.hostLanIps || getLocalLanIpv4Addresses();
  const diagnostic = diagnoseSamsungTv({
    ip: info.ip,
    developerMode: info.developerMode,
    developerIp: info.developerIp,
    sdbPortOpen,
    hostLanIps,
  });

  /** @type {DiscoveredSamsungTv} */
  const tv = {
    ip: info.ip,
    modelName: info.modelName,
    friendlyName: info.friendlyName,
    ...(info.tizenVersion ? { tizenVersion: info.tizenVersion } : {}),
    developerMode: info.developerMode,
    ...(info.developerIp ? { developerIp: info.developerIp } : {}),
    sdbPortOpen,
    ...(diagnostic ? { diagnostic } : {}),
  };
  return tv;
}

/**
 * Discovers Samsung Tizen TVs across the local RFC1918 `/24` interface neighborhood
 * (plus optional SSDP `M-SEARCH` and explicit candidate IPs) with bounded concurrency.
 *
 * @param {{
 *   explicitIps?: readonly string[],
 *   enableSsdp?: boolean,
 *   sweepLocalSubnets?: boolean,
 *   concurrency?: number,
 *   httpPort?: number,
 *   sdbPort?: number,
 *   httpTimeoutMs?: number,
 *   sdbTimeoutMs?: number,
 *   ssdpTimeoutMs?: number,
 *   hostLanIps?: readonly string[],
 *   httpRequest?: typeof http.request,
 *   socketFactory?: (opts: { host: string, port: number }) => any,
 * }} [options]
 * @returns {Promise<DiscoveredSamsungTv[]>}
 */
export async function discoverSamsungTvs(options = {}) {
  const hostLanIps = options.hostLanIps
    ? Array.from(options.hostLanIps)
    : getLocalLanIpv4Addresses();
  const concurrency = Math.max(1, Math.min(64, Number(options.concurrency) || 24));
  const enableSsdp = options.enableSsdp !== false;
  const sweepLocalSubnets = options.sweepLocalSubnets !== false;

  /** @type {Set<string>} */
  const candidateSet = new Set();

  if (Array.isArray(options.explicitIps)) {
    for (const ip of options.explicitIps) {
      if (isPrivateOrLoopbackIpv4(ip)) {
        candidateSet.add(ip.trim());
      }
    }
  }

  if (enableSsdp) {
    const ssdpIps = await discoverSsdpSamsungIps({ timeoutMs: options.ssdpTimeoutMs });
    for (const ip of ssdpIps) {
      if (isPrivateOrLoopbackIpv4(ip)) {
        candidateSet.add(ip);
      }
    }
  }

  if (sweepLocalSubnets) {
    const selfIpSet = new Set(hostLanIps);
    /** @type {Set<string>} */
    const prefixes = new Set();
    for (const localIp of hostLanIps) {
      const octets = parseIpv4Octets(localIp);
      if (octets) {
        prefixes.add(`${octets[0]}.${octets[1]}.${octets[2]}`);
      }
    }
    for (const prefix of prefixes) {
      for (let last = 1; last <= 254; last += 1) {
        const ip = `${prefix}.${last}`;
        if (!selfIpSet.has(ip)) {
          candidateSet.add(ip);
        }
      }
    }
  }

  const candidates = Array.from(candidateSet);
  /** @type {DiscoveredSamsungTv[]} */
  const discovered = [];
  let cursor = 0;

  async function worker() {
    while (cursor < candidates.length) {
      const idx = cursor;
      cursor += 1;
      const ip = candidates[idx];
      const tv = await probeSamsungTv(ip, {
        httpPort: options.httpPort,
        sdbPort: options.sdbPort,
        httpTimeoutMs: options.httpTimeoutMs,
        sdbTimeoutMs: options.sdbTimeoutMs,
        hostLanIps,
        httpRequest: options.httpRequest,
        socketFactory: options.socketFactory,
      });
      if (tv) {
        discovered.push(tv);
      }
    }
  }

  const workerCount = Math.min(concurrency, candidates.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  discovered.sort((a, b) => {
    const aReady = a.sdbPortOpen && !a.diagnostic ? 0 : 1;
    const bReady = b.sdbPortOpen && !b.diagnostic ? 0 : 1;
    if (aReady !== bReady) return aReady - bReady;
    return a.ip.localeCompare(b.ip);
  });

  return discovered;
}
