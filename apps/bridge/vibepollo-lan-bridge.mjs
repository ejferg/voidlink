#!/usr/bin/env node
/**
 * Cynthia — Zero-Dependency LAN HTTP-to-HTTPS Bridge & RFC 8628 TV Pairing Service
 *
 * Uses ONLY built-in Node.js modules (`node:crypto`, `node:fs`, `node:http`,
 * `node:https`, `node:net`, `node:os`, `node:path`, `node:tls`, `node:url`) so
 * `apps/bridge/dist/` can be copied straight onto a Windows Vibepollo PC
 * with zero `node_modules` or monorepo dependency.
 *
 * Security boundaries:
 *  - Restricts ALL proxy, WebSocket upgrade, /ping, and /pair routes strictly to
 *    loopback (127.0.0.0/8, ::1), RFC1918 private LAN (10/8, 172.16/12, 192.168/16),
 *    and Tailscale CGNAT (100.64.0.0/10) client IPs. Rejects public & link-local IPs.
 *  - Never logs raw Vibepollo Bearer tokens, passwords, or deviceCodes.
 *  - Stores pairing sessions strictly in memory (Map) with 300s TTL, separated
 *    256-bit deviceCode vs 4-digit PIN, 5-attempt lockout, and atomic single-use
 *    deletion on `/vibepollo-bridge/pair/poll` token delivery.
 *
 * Usage:
 *   node apps/bridge/vibepollo-lan-bridge.mjs
 *   (or copy apps/bridge/dist/ to Windows and run `node vibepollo-lan-bridge.mjs`)
 *
 * Optional environment variables:
 *   BRIDGE_HOST=0.0.0.0                     Listen interface (default: 0.0.0.0)
 *   BRIDGE_PORT=47991                       Listen HTTP port (default: 47991)
 *   VIBEPOLLO_TARGET=https://127.0.0.1:47990 Upstream Vibepollo URL
 *   BRIDGE_ALLOW_ORIGIN=*                   CORS Access-Control-Allow-Origin (default: *)
 *   VIBEPOLLO_BRIDGE_TOKEN=...              Optional pre-saved scoped token for one-tap pairing
 *   BRIDGE_TOKEN_FILE=./bridge-token.json   Optional JSON file { "token": "..." } for one-tap pairing
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import {
  ADMIN_CERTS_IMPORT_PATH,
  ADMIN_CERTS_OAUTH_ISSUE_PATH,
  ADMIN_CERTS_OAUTH_URL_PATH,
  ADMIN_CSRF_HEADER,
  ADMIN_DASHBOARD_PATH,
  ADMIN_DEPLOY_PATH,
  ADMIN_STATUS_PATH,
  ADMIN_TVS_PROBE_PATH,
  ADMIN_TVS_SCAN_PATH,
  ADMIN_WEBOS_DEPLOY_PATH,
  ADMIN_WEBOS_PAIR_PATH,
  ADMIN_WEBOS_PROBE_PATH,
  ADMIN_WEBOS_SCAN_PATH,
  ADMIN_WGT_APPLY_UPDATE_PATH,
  ADMIN_WGT_CHECK_UPDATE_PATH,
  applyLatestWgtUpdate,
  buildSamsungOAuthStartUrl,
  checkLatestWgtRelease,
  createCertStore,
  createWebOsKeyStore,
  deployIpkToWebOsTv,
  deployWgtToSamsungTv,
  discoverSamsungTvs,
  discoverWebOsTvs,
  isPrivateOrLoopbackIpv4,
  pairWebOsTv,
  probeSamsungTv,
  probeWebOsTv,
  renderAdminDashboardPage,
  resolveIpkInfo,
  resolveUnsignedWgtInfo,
} from "./deployer/index.mjs";

export {
  ADMIN_CERTS_IMPORT_PATH,
  ADMIN_CERTS_OAUTH_ISSUE_PATH,
  ADMIN_CERTS_OAUTH_URL_PATH,
  ADMIN_CSRF_HEADER,
  ADMIN_DASHBOARD_PATH,
  ADMIN_DEPLOY_PATH,
  ADMIN_STATUS_PATH,
  ADMIN_TVS_PROBE_PATH,
  ADMIN_TVS_SCAN_PATH,
  ADMIN_WEBOS_DEPLOY_PATH,
  ADMIN_WEBOS_PAIR_PATH,
  ADMIN_WEBOS_PROBE_PATH,
  ADMIN_WEBOS_SCAN_PATH,
  ADMIN_WGT_APPLY_UPDATE_PATH,
  ADMIN_WGT_CHECK_UPDATE_PATH,
};

// ---------------------------------------------------------------------------
// Protocol Constants (mirrors @cynthia/core)
// ---------------------------------------------------------------------------

export const PAIR_START_PATH = "/vibepollo-bridge/pair/start";
export const PAIR_POLL_PATH = "/vibepollo-bridge/pair/poll";
export const PAIR_APPROVE_PATH = "/vibepollo-bridge/pair/approve";
export const PAIR_PAGE_PATH = "/pair";
export const WEB_PLAY_PATH = "/play";
export const BRIDGE_PING_PATH = "/vibepollo-bridge/ping";

export const PAIR_TTL_SECONDS = 300;
export const PAIR_POLL_INTERVAL_MS = 2000;
export const PAIR_PIN_LENGTH = 4;
export const PAIR_MAX_PIN_ATTEMPTS = 5;

const MAX_JSON_BODY_BYTES = 16 * 1024;
const MAX_ADMIN_JSON_BODY_BYTES = 512 * 1024;
const MAX_ACTIVE_PAIR_SESSIONS = 32;

/**
 * Least-privilege Vibepollo API token scopes required by Cynthia-Tizen
 * (mirrors route registrations in Nonary/Vibepollo confighttp.cpp).
 */
export const VIBEPOLLO_CLIENT_SCOPES = [
  { path: "/api/apps", methods: ["GET"] },
  { path: "/api/apps/([^/]+)/cover", methods: ["GET"] },
  { path: "/api/apps/([A-Fa-f0-9-]+)/cover", methods: ["GET"] },
  { path: "/api/apps/close", methods: ["POST"] },
  { path: "/api/session/status", methods: ["GET"] },
  { path: "/api/host/info", methods: ["GET"] },
  { path: "/api/restart", methods: ["POST"] },
  { path: "/api/webrtc/capabilities", methods: ["GET"] },
  { path: "/api/webrtc/sessions", methods: ["GET", "POST"] },
  { path: "/api/webrtc/sessions/([A-Fa-f0-9-]+)", methods: ["GET", "DELETE"] },
  { path: "/api/webrtc/sessions/([A-Fa-f0-9-]+)/offer", methods: ["POST"] },
  { path: "/api/webrtc/sessions/([A-Fa-f0-9-]+)/answer", methods: ["GET"] },
  { path: "/api/webrtc/sessions/([A-Fa-f0-9-]+)/ice", methods: ["GET", "POST"] },
  { path: "/api/webrtc/sessions/([A-Fa-f0-9-]+)/ice/stream", methods: ["GET"] },
];

// ---------------------------------------------------------------------------
// Pure IPv4 / Private Network Allowlist (mirrors @cynthia/core/network.ts)
// ---------------------------------------------------------------------------

/**
 * @param {string} ipv4
 * @returns {[number, number, number, number] | null}
 */
function parseIpv4Octets(ipv4) {
  const match = ipv4.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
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
 * @returns {string | null}
 */
export function normalizeIpv4Address(rawIp) {
  if (typeof rawIp !== "string") return null;
  let s = rawIp.trim();
  if (!s) return null;
  if (s.charAt(0) === "[" && s.charAt(s.length - 1) === "]") {
    s = s.slice(1, -1).trim();
  }
  const zoneIdx = s.indexOf("%");
  if (zoneIdx !== -1) {
    s = s.slice(0, zoneIdx).trim();
  }
  const lower = s.toLowerCase();
  if (lower === "::1" || lower === "0:0:0:0:0:0:0:1") {
    return "127.0.0.1";
  }
  let candidate = s;
  if (lower.startsWith("::ffff:")) {
    candidate = s.slice(7);
  } else if (lower.startsWith("0:0:0:0:0:ffff:")) {
    candidate = s.slice(15);
  }
  const octets = parseIpv4Octets(candidate);
  if (!octets) return null;
  return `${octets[0]}.${octets[1]}.${octets[2]}.${octets[3]}`;
}

/**
 * @param {string} rawIp
 * @returns {number | null}
 */
function normalizeToUint32(rawIp) {
  const normalized = normalizeIpv4Address(rawIp);
  if (!normalized) return null;
  const octets = parseIpv4Octets(normalized);
  if (!octets) return null;
  return (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
}

/**
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isLoopbackIp(rawIp) {
  const u32 = normalizeToUint32(rawIp);
  return u32 !== null && ((u32 & 0xff000000) >>> 0) === 0x7f000000;
}

/**
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isRfc1918PrivateIpv4(rawIp) {
  const u32 = normalizeToUint32(rawIp);
  if (u32 === null) return false;
  if (((u32 & 0xff000000) >>> 0) === 0x0a000000) return true;
  if (((u32 & 0xfff00000) >>> 0) === 0xac100000) return true;
  if (((u32 & 0xffff0000) >>> 0) === 0xc0a80000) return true;
  return false;
}

/**
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isTailscaleCgnatIpv4(rawIp) {
  const u32 = normalizeToUint32(rawIp);
  return u32 !== null && ((u32 & 0xffc00000) >>> 0) === 0x64400000;
}

/**
 * Strictly allows ONLY loopback, RFC1918 private LAN, or Tailscale CGNAT IPs.
 * Rejects link-local (169.254.0.0/16), public internet IPs, and malformed values.
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isAllowedBridgeClientIp(rawIp) {
  return isLoopbackIp(rawIp) || isRfc1918PrivateIpv4(rawIp) || isTailscaleCgnatIpv4(rawIp);
}

/**
 * @param {unknown} input
 * @returns {string | null}
 */
export function normalizePairPin(input) {
  if (typeof input !== "string") return null;
  const cleaned = input.replace(/[\s-]+/g, "");
  return /^\d{4}$/.test(cleaned) ? cleaned : null;
}

/**
 * @param {string} bridgeBaseUrl
 * @param {string} pin
 * @returns {import("@cynthia/core").PairUrls}
 */
export function buildPairUrls(bridgeBaseUrl, pin) {
  const base = String(bridgeBaseUrl || "").trim().replace(/\/+$/, "");
  const verificationUrl = base + PAIR_PAGE_PATH;
  const normalizedPin = normalizePairPin(pin);
  const queryPin = normalizedPin !== null ? normalizedPin : encodeURIComponent(String(pin || "").trim());
  return {
    verificationUrl,
    verificationUrlComplete: queryPin ? `${verificationUrl}?pin=${queryPin}` : verificationUrl,
  };
}

// ---------------------------------------------------------------------------
// In-Memory RFC 8628 Pairing Store (300s TTL, 5-attempt lockout, single-use)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} InternalPairSession
 * @property {string} deviceCode
 * @property {string} pin
 * @property {string} deviceName
 * @property {string} clientPlatform
 * @property {"pending" | "approved" | "locked"} status
 * @property {number} createdAt
 * @property {number} expiresAt
 * @property {number} failedAttempts
 * @property {string | null} token
 */

/**
 * @param {{ ttlSeconds?: number; maxAttempts?: number; now?: () => number }} [options]
 */
export function createPairingStore(options) {
  const opts = options || {};
  const ttlMs = (Number(opts.ttlSeconds) || PAIR_TTL_SECONDS) * 1000;
  const maxAttempts = Number(opts.maxAttempts) || PAIR_MAX_PIN_ATTEMPTS;
  const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();

  /** @type {Map<string, InternalPairSession>} */
  const sessionsByDeviceCode = new Map();

  function purgeExpired() {
    const now = nowFn();
    for (const [code, session] of sessionsByDeviceCode.entries()) {
      if (now >= session.expiresAt) {
        sessionsByDeviceCode.delete(code);
      }
    }
  }

  function generateUniquePin() {
    /** @type {Set<string>} */
    const activePins = new Set();
    for (const session of sessionsByDeviceCode.values()) {
      if (session.status === "pending") {
        activePins.add(session.pin);
      }
    }
    for (let i = 0; i < 64; i += 1) {
      const candidate = String(crypto.randomInt(0, 10000)).padStart(PAIR_PIN_LENGTH, "0");
      if (!activePins.has(candidate)) {
        return candidate;
      }
    }
    return String(crypto.randomInt(0, 10000)).padStart(PAIR_PIN_LENGTH, "0");
  }

  /**
   * @param {string} pin
   * @returns {InternalPairSession | null}
   */
  function findSessionByPin(pin) {
    purgeExpired();
    for (const session of sessionsByDeviceCode.values()) {
      if (session.pin === pin) {
        return session;
      }
    }
    return null;
  }

  /**
   * @param {{ deviceName?: string; clientPlatform?: string }} [req]
   */
  function startSession(req) {
    purgeExpired();
    // Cap concurrent in-memory sessions to protect against local memory exhaustion.
    while (sessionsByDeviceCode.size >= MAX_ACTIVE_PAIR_SESSIONS) {
      const oldestKey = sessionsByDeviceCode.keys().next().value;
      if (!oldestKey) break;
      sessionsByDeviceCode.delete(oldestKey);
    }

    const deviceCode = crypto.randomBytes(32).toString("base64url");
    const pin = generateUniquePin();
    const now = nowFn();
    const rawName = req && typeof req.deviceName === "string" ? req.deviceName.trim().slice(0, 64) : "";
    const rawPlatform = req && typeof req.clientPlatform === "string" ? req.clientPlatform.trim().slice(0, 24) : "tizen";

    /** @type {InternalPairSession} */
    const session = {
      deviceCode,
      pin,
      deviceName: rawName || "Cynthia TV",
      clientPlatform: rawPlatform || "tizen",
      status: "pending",
      createdAt: now,
      expiresAt: now + ttlMs,
      failedAttempts: 0,
      token: null,
    };
    sessionsByDeviceCode.set(deviceCode, session);
    return {
      deviceCode: session.deviceCode,
      pin: session.pin,
      expiresIn: Math.ceil(ttlMs / 1000),
      deviceName: session.deviceName,
    };
  }

  /**
   * Polls a session by its 256-bit `deviceCode`.
   * Atomically deletes the session when delivering an `"approved"` token (single-use).
   * @param {string} deviceCode
   * @param {string} hostName
   * @returns {import("@cynthia/core").PairPollResponse}
   */
  function pollSession(deviceCode, hostName) {
    purgeExpired();
    if (typeof deviceCode !== "string" || !deviceCode) {
      return { status: "expired" };
    }
    const session = sessionsByDeviceCode.get(deviceCode);
    if (!session) {
      return { status: "expired" };
    }
    const remainingMs = session.expiresAt - nowFn();
    if (remainingMs <= 0) {
      sessionsByDeviceCode.delete(deviceCode);
      return { status: "expired" };
    }
    if (session.status === "locked") {
      sessionsByDeviceCode.delete(deviceCode);
      return { status: "locked" };
    }
    if (session.status === "approved" && session.token) {
      const token = session.token;
      // Atomic single-use deletion BEFORE returning token to caller.
      session.token = null;
      sessionsByDeviceCode.delete(deviceCode);
      return {
        status: "approved",
        token,
        hostName,
      };
    }
    return {
      status: "pending",
      expiresIn: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }

  /**
   * Records a wrong-PIN guess across active pending sessions so brute-forcing
   * random 4-digit PINs locks out pending sessions after `maxAttempts` tries.
   * @returns {{ locked: boolean; attemptsRemaining: number }}
   */
  function recordInvalidPinGuess() {
    purgeExpired();
    let minRemaining = maxAttempts;
    let lockedAny = false;
    let hadPending = false;
    for (const session of sessionsByDeviceCode.values()) {
      if (session.status !== "pending") continue;
      hadPending = true;
      session.failedAttempts += 1;
      const rem = Math.max(0, maxAttempts - session.failedAttempts);
      if (rem < minRemaining) minRemaining = rem;
      if (session.failedAttempts >= maxAttempts) {
        session.status = "locked";
        session.token = null;
        lockedAny = true;
      }
    }
    if (!hadPending) {
      return { locked: false, attemptsRemaining: 0 };
    }
    return {
      locked: lockedAny && minRemaining === 0,
      attemptsRemaining: minRemaining,
    };
  }

  /**
   * Records a failed auth/token verification attempt against a matched session.
   * @param {InternalPairSession} session
   * @returns {{ locked: boolean; attemptsRemaining: number }}
   */
  function recordSessionAuthFailure(session) {
    session.failedAttempts += 1;
    const remaining = Math.max(0, maxAttempts - session.failedAttempts);
    if (session.failedAttempts >= maxAttempts) {
      session.status = "locked";
      session.token = null;
      return { locked: true, attemptsRemaining: 0 };
    }
    return { locked: false, attemptsRemaining: remaining };
  }

  /**
   * Marks a pending session as approved in memory (waiting for single-use poll claim).
   * @param {InternalPairSession} session
   * @param {string} token
   */
  function approveSession(session, token) {
    session.token = token;
    session.status = "approved";
  }

  function size() {
    purgeExpired();
    return sessionsByDeviceCode.size;
  }

  function clear() {
    sessionsByDeviceCode.clear();
  }

  return {
    startSession,
    pollSession,
    findSessionByPin,
    recordInvalidPinGuess,
    recordSessionAuthFailure,
    approveSession,
    purgeExpired,
    size,
    clear,
  };
}

// ---------------------------------------------------------------------------
// Network & Saved Host Token Helpers
// ---------------------------------------------------------------------------

function listLanIpv4s() {
  /** @type {Array<{ name: string; address: string }>} */
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal) {
        result.push({ name, address: entry.address });
      }
    }
  }
  return result;
}

/**
 * Picks the best reachable LAN IPv4 address for embedding into QR URLs when
 * `/pair/start` was reached via loopback or an unqualified host header.
 * @returns {string}
 */
function pickPreferredLanIpv4() {
  const addrs = listLanIpv4s();
  const rfc1918 = addrs.find((a) => isRfc1918PrivateIpv4(a.address));
  if (rfc1918) return rfc1918.address;
  const tailscale = addrs.find((a) => isTailscaleCgnatIpv4(a.address));
  if (tailscale) return tailscale.address;
  return addrs[0] ? addrs[0].address : "127.0.0.1";
}

/**
 * Resolves the bridge base URL to embed in QR codes / verification URLs.
 * @param {http.IncomingMessage} req
 * @param {number} listenPort
 * @returns {string}
 */
function resolveBridgePublicBaseUrl(req, listenPort) {
  const rawHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  if (rawHost) {
    const hostOnly = rawHost.replace(/^\[/, "").replace(/\](:\d+)?$/, "").split(":")[0];
    if (hostOnly && hostOnly !== "localhost" && !isLoopbackIp(hostOnly)) {
      return `http://${rawHost}`;
    }
  }
  return `http://${pickPreferredLanIpv4()}:${listenPort}`;
}

/**
 * Reads an optional pre-saved host Vibepollo token from environment variable or
 * local `bridge-token.json` (never logged).
 * @param {string} tokenFilePath
 * @returns {string | null}
 */
export function loadSavedHostToken(tokenFilePath) {
  const envToken = (process.env.VIBEPOLLO_BRIDGE_TOKEN || process.env.VIBEPOLLO_API_TOKEN || "").trim();
  if (envToken) {
    return envToken;
  }
  try {
    if (!tokenFilePath || !fs.existsSync(tokenFilePath)) {
      return null;
    }
    const raw = fs.readFileSync(tokenFilePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.token === "string" && parsed.token.trim()) {
      return parsed.token.trim();
    }
    if (parsed && typeof parsed.apiToken === "string" && parsed.apiToken.trim()) {
      return parsed.apiToken.trim();
    }
  } catch (_err) {
    // Malformed or unreadable bridge-token.json is treated as absent.
  }
  return null;
}

// ---------------------------------------------------------------------------
// Self-Contained Dark-Mode Mobile Approval Page (`GET /pair`)
// ---------------------------------------------------------------------------

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renders the zero-dependency offline dark-mode mobile approval page at `GET /pair`.
 * @param {{ hostName: string; prefillPin: string; hasSavedHostToken: boolean }} params
 * @returns {string}
 */
export function renderMobilePairPage(params) {
  const safeHost = escapeHtml(params.hostName || "Vibepollo PC");
  const safePin = normalizePairPin(params.prefillPin) || "";
  const hasSaved = Boolean(params.hasSavedHostToken);
  const initialMode = hasSaved ? "saved" : "credentials";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#0D1021" />
  <meta name="color-scheme" content="dark" />
  <title>Pair TV — Cynthia (${safeHost})</title>
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    @font-face {
      font-family: "Outfit";
      font-style: normal;
      font-weight: 600;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/outfit-600.woff2") format("woff2");
    }
    @font-face {
      font-family: "Outfit";
      font-style: normal;
      font-weight: 700;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/outfit-700.woff2") format("woff2");
    }
    @font-face {
      font-family: "DM Sans";
      font-style: normal;
      font-weight: 400;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/dm-sans-400.woff2") format("woff2");
    }
    @font-face {
      font-family: "DM Sans";
      font-style: normal;
      font-weight: 500;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/dm-sans-500.woff2") format("woff2");
    }
    @font-face {
      font-family: "DM Sans";
      font-style: normal;
      font-weight: 600;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/dm-sans-600.woff2") format("woff2");
    }
    @font-face {
      font-family: "Space Grotesk";
      font-style: normal;
      font-weight: 500;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/space-grotesk-500.woff2") format("woff2");
    }
    @font-face {
      font-family: "Space Grotesk";
      font-style: normal;
      font-weight: 700;
      font-display: swap;
      src: url("/vibepollo-bridge/assets/fonts/space-grotesk-700.woff2") format("woff2");
    }
    :root {
      --cynthia-bg-canvas: #0D1021;
      --cynthia-bg-ambient: radial-gradient(circle at 14% 8%, #181F42 0%, #0D1021 60%);
      --cynthia-surface-1: #131830;
      --cynthia-surface-2: #1A2140;
      --cynthia-surface-overlay: rgba(13, 16, 33, 0.94);
      --cynthia-border-subtle: rgba(169, 184, 255, 0.14);
      --cynthia-border-strong: rgba(169, 184, 255, 0.28);
      --cynthia-periwinkle: #A9B8FF;
      --cynthia-iris: #7C6AE6;
      --cynthia-iris-hover: #8B7BF0;
      --cynthia-pearl: #EEF1FA;
      --cynthia-text-secondary: #B4BEE0;
      --cynthia-text-muted: #7E88B0;
      --cynthia-focus-border: 2px solid #EEF1FA;
      --cynthia-focus-glow: 0 0 0 4px rgba(169, 184, 255, 0.28), 0 8px 24px rgba(13, 16, 33, 0.65);
      --cynthia-online-bg: rgba(34, 197, 94, 0.14);
      --cynthia-online-text: #86EFAC;
      --cynthia-online-dot: #22C55E;
      --cynthia-danger-bg: #351728;
      --cynthia-danger-border: rgba(255, 143, 163, 0.32);
      --cynthia-danger-text: #FF8FA3;
      --cynthia-font-heading: 'Outfit', -apple-system, BlinkMacSystemFont, sans-serif;
      --cynthia-font-body: 'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      --cynthia-font-accent: 'Space Grotesk', ui-monospace, SFMono-Regular, monospace;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background-color: var(--cynthia-bg-canvas);
      background-image: var(--cynthia-bg-ambient);
      color: var(--cynthia-pearl);
      font-family: var(--cynthia-font-body);
      line-height: 1.45;
      -webkit-font-smoothing: antialiased;
    }
    .wrap {
      max-width: 440px;
      margin: 0 auto;
      padding: 24px 18px 40px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 18px;
    }
    .brand-icon {
      width: 44px;
      height: 44px;
      border-radius: 14px;
      background: var(--cynthia-surface-1);
      border: 1px solid var(--cynthia-border-strong);
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .cynthia-wordmark {
      font-family: var(--cynthia-font-heading);
      font-weight: 700;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--cynthia-pearl);
    }
    .brand h1 {
      margin: 0;
      font-family: var(--cynthia-font-heading);
      font-size: 19px;
      font-weight: 700;
      display: flex;
      align-items: baseline;
      gap: 8px;
      flex-wrap: wrap;
    }
    .brand-tag {
      font-family: var(--cynthia-font-body);
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0;
      color: var(--cynthia-periwinkle);
    }
    .brand p {
      margin: 2px 0 0;
      font-size: 13px;
      color: var(--cynthia-text-secondary);
    }
    .card {
      background: var(--cynthia-surface-1);
      border: 1px solid var(--cynthia-border-subtle);
      border-radius: 24px;
      padding: 22px;
    }
    .host-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 999px;
      background: var(--cynthia-online-bg);
      border: 1px solid rgba(34, 197, 94, 0.28);
      font-family: var(--cynthia-font-accent);
      font-size: 13px;
      font-weight: 600;
      color: var(--cynthia-online-text);
      margin-bottom: 18px;
    }
    .host-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--cynthia-online-dot);
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      color: var(--cynthia-text-secondary);
      margin-bottom: 6px;
    }
    .pin-input {
      width: 100%;
      height: 58px;
      border-radius: 16px;
      border: 2px solid var(--cynthia-border-strong);
      background: #0E1226;
      color: var(--cynthia-periwinkle);
      font-family: var(--cynthia-font-accent);
      font-variant-numeric: tabular-nums;
      font-size: 30px;
      font-weight: 700;
      letter-spacing: 0.4em;
      text-align: center;
      padding: 0 12px 0 24px;
      outline: none;
      margin-bottom: 18px;
    }
    .pin-input:focus {
      border: var(--cynthia-focus-border);
      box-shadow: var(--cynthia-focus-glow);
      background: var(--cynthia-surface-2);
    }
    .tabs {
      display: flex;
      gap: 6px;
      background: #0E1226;
      border: 1px solid var(--cynthia-border-subtle);
      border-radius: 16px;
      padding: 5px;
      margin-bottom: 18px;
    }
    .tab-btn {
      flex: 1;
      border: 2px solid transparent;
      border-radius: 12px;
      background: transparent;
      color: var(--cynthia-text-secondary);
      font-family: var(--cynthia-font-body);
      font-size: 13px;
      font-weight: 600;
      padding: 10px 8px;
      cursor: pointer;
    }
    .tab-btn.is-active {
      background: var(--cynthia-iris);
      color: var(--cynthia-pearl);
    }
    .tab-btn:focus {
      border: var(--cynthia-focus-border);
      box-shadow: var(--cynthia-focus-glow);
      outline: none;
    }
    .field {
      margin-bottom: 14px;
    }
    .text-input {
      width: 100%;
      height: 46px;
      border-radius: 14px;
      border: 1.5px solid var(--cynthia-border-strong);
      background: #0E1226;
      color: var(--cynthia-pearl);
      font-family: var(--cynthia-font-body);
      font-size: 15px;
      padding: 0 14px;
      outline: none;
    }
    .text-input:focus {
      border: var(--cynthia-focus-border);
      box-shadow: var(--cynthia-focus-glow);
      background: var(--cynthia-surface-2);
    }
    .hint {
      font-size: 12.5px;
      color: var(--cynthia-text-secondary);
      margin: 0 0 16px;
    }
    code {
      font-family: var(--cynthia-font-accent);
      color: var(--cynthia-periwinkle);
      background: rgba(169, 184, 255, 0.10);
      padding: 1px 6px;
      border-radius: 5px;
    }
    .primary-btn {
      width: 100%;
      height: 52px;
      border: 2px solid transparent;
      border-radius: 16px;
      background: var(--cynthia-iris);
      color: var(--cynthia-pearl);
      font-family: var(--cynthia-font-heading);
      font-size: 16px;
      font-weight: 700;
      cursor: pointer;
    }
    .primary-btn:hover:not(:disabled) {
      background: var(--cynthia-iris-hover);
    }
    .primary-btn:focus {
      border: var(--cynthia-focus-border);
      box-shadow: var(--cynthia-focus-glow);
      outline: none;
    }
    .primary-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .status-box {
      margin-top: 16px;
      padding: 13px 15px;
      border-radius: 14px;
      font-size: 14px;
      display: none;
    }
    .status-box.is-error {
      display: block;
      background: var(--cynthia-danger-bg);
      border: 1px solid var(--cynthia-danger-border);
      color: var(--cynthia-danger-text);
    }
    .status-box.is-success {
      display: block;
      background: var(--cynthia-online-bg);
      border: 1px solid rgba(34, 197, 94, 0.42);
      color: var(--cynthia-online-text);
    }
    .pane[hidden] { display: none; }
    .footer-note {
      margin-top: 16px;
      text-align: center;
      font-size: 12px;
      color: var(--cynthia-text-muted);
    }
  </style>
</head>
<body>
  <main class="wrap">
    <header class="brand">
      <div class="brand-icon" aria-hidden="true">
        <svg class="cynthia-emblem" viewBox="0 0 32 32" width="26" height="26" fill="none" aria-hidden="true">
          <defs>
            <linearGradient id="cynthia-crescent-grad-pair" x1="4" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#EEF1FA" />
              <stop offset="45%" stop-color="#A9B8FF" />
              <stop offset="100%" stop-color="#7C6AE6" />
            </linearGradient>
          </defs>
          <path d="M25.5 9.2A12.2 12.2 0 1 1 9.4 5.6" stroke="#7C6AE6" stroke-width="1.5" stroke-linecap="round" opacity="0.65" />
          <path d="M20.8 25.4A10.2 10.2 0 1 1 20.8 6.6A8.1 8.1 0 1 0 20.8 25.4Z" fill="url(#cynthia-crescent-grad-pair)" />
          <path d="M15.2 11.7C15.2 11.0 16.0 10.6 16.6 11.0L23.4 15.3C24.0 15.6 24.0 16.4 23.4 16.7L16.6 21.0C16.0 21.4 15.2 21.0 15.2 20.3V11.7Z" fill="#EEF1FA" />
        </svg>
      </div>
      <div>
        <h1><span class="cynthia-wordmark">CYNTHIA</span><span class="brand-tag">Pair TV</span></h1>
        <p>Approve TV access on your local LAN</p>
      </div>
    </header>

    <section class="card">
      <div class="host-pill">
        <span class="host-dot"></span>
        <span>${safeHost}</span>
      </div>

      <form id="pair-form" autocomplete="off">
        <label for="pin-input">4-Digit PIN Shown on TV</label>
        <input
          id="pin-input"
          class="pin-input"
          type="text"
          inputmode="numeric"
          pattern="[0-9]*"
          maxlength="4"
          placeholder="0000"
          value="${safePin}"
          required
        />

        <div class="tabs" role="tablist" aria-label="Approval method">
          ${hasSaved ? '<button type="button" class="tab-btn" data-mode="saved">One-Tap</button>' : ""}
          <button type="button" class="tab-btn" data-mode="credentials">Vibepollo Login</button>
          <button type="button" class="tab-btn" data-mode="token">Paste Token</button>
        </div>

        ${hasSaved
      ? `<div class="pane" data-pane="saved">
                <p class="hint">Approve immediately using the pre-configured scoped token saved on <strong>${safeHost}</strong>.</p>
              </div>`
      : ""
    }

        <div class="pane" data-pane="credentials">
          <p class="hint">Sign in with your Vibepollo Web UI admin credentials to automatically mint a least-privilege API token for this TV.</p>
          <div class="field">
            <label for="username-input">Vibepollo Username</label>
            <input id="username-input" class="text-input" type="text" autocomplete="username" placeholder="Admin username" />
          </div>
          <div class="field">
            <label for="password-input">Vibepollo Password</label>
            <input id="password-input" class="text-input" type="password" autocomplete="current-password" placeholder="Admin password" />
          </div>
        </div>

        <div class="pane" data-pane="token">
          <p class="hint">Paste a scoped Vibepollo Bearer API token. The bridge will verify it against <code>/api/apps</code> before approving the TV.</p>
          <div class="field">
            <label for="token-input">Vibepollo Scoped API Token</label>
            <input id="token-input" class="text-input" type="password" autocomplete="off" spellcheck="false" placeholder="Paste scoped Bearer token" />
          </div>
        </div>

        <button id="submit-btn" class="primary-btn" type="submit">Approve TV</button>
        <div id="status-box" class="status-box" role="status" aria-live="polite"></div>
      </form>
    </section>

    <p class="footer-note">Local LAN &amp; Tailscale only · Single-use 5-minute pairing code</p>
  </main>

  <script>
    (function () {
      var mode = ${JSON.stringify(initialMode)};
      var form = document.getElementById("pair-form");
      var pinInput = document.getElementById("pin-input");
      var userInput = document.getElementById("username-input");
      var passInput = document.getElementById("password-input");
      var tokenInput = document.getElementById("token-input");
      var submitBtn = document.getElementById("submit-btn");
      var statusBox = document.getElementById("status-box");
      var tabBtns = document.querySelectorAll(".tab-btn");
      var panes = document.querySelectorAll(".pane");

      function setMode(nextMode) {
        mode = nextMode;
        for (var i = 0; i < tabBtns.length; i += 1) {
          tabBtns[i].classList.toggle("is-active", tabBtns[i].getAttribute("data-mode") === mode);
        }
        for (var j = 0; j < panes.length; j += 1) {
          panes[j].hidden = panes[j].getAttribute("data-pane") !== mode;
        }
      }

      for (var i = 0; i < tabBtns.length; i += 1) {
        (function (btn) {
          btn.addEventListener("click", function () {
            setMode(btn.getAttribute("data-mode"));
          });
        })(tabBtns[i]);
      }
      setMode(mode);

      pinInput.addEventListener("input", function () {
        pinInput.value = pinInput.value.replace(/[^0-9]/g, "").slice(0, 4);
      });

      function showStatus(msg, isSuccess) {
        statusBox.textContent = msg;
        statusBox.className = "status-box " + (isSuccess ? "is-success" : "is-error");
      }

      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var pin = pinInput.value.replace(/[^0-9]/g, "");
        if (pin.length !== 4) {
          showStatus("Enter the exact 4-digit PIN displayed on your TV.", false);
          return;
        }

        var payload = { pin: pin, mode: mode };
        if (mode === "credentials") {
          if (!userInput.value.trim() || !passInput.value) {
            showStatus("Enter your Vibepollo username and password.", false);
            return;
          }
          payload.username = userInput.value.trim();
          payload.password = passInput.value;
        } else if (mode === "token") {
          if (!tokenInput.value.trim()) {
            showStatus("Paste a Vibepollo API token first.", false);
            return;
          }
          payload.token = tokenInput.value.trim();
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Approving…";
        statusBox.className = "status-box";

        fetch(${JSON.stringify(PAIR_APPROVE_PATH)}, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept": "application/json" },
          body: JSON.stringify(payload)
        })
          .then(function (res) {
            return res.json().catch(function () { return { ok: false, error: "Unexpected response (" + res.status + ")" }; });
          })
          .then(function (data) {
            if (data && data.ok) {
              var label = data.deviceName ? data.deviceName : "your TV";
              showStatus("Paired " + label + " with " + (data.hostName || "host") + "! You can close this page.", true);
              submitBtn.textContent = "Approved";
              passInput.value = "";
              tokenInput.value = "";
            } else {
              var errText = (data && data.error) || "Pairing failed.";
              if (data && typeof data.attemptsRemaining === "number" && data.errorCode !== "LOCKED") {
                errText += " (" + data.attemptsRemaining + " attempt" + (data.attemptsRemaining === 1 ? "" : "s") + " left)";
              }
              showStatus(errText, false);
              submitBtn.disabled = false;
              submitBtn.textContent = "Approve TV";
            }
          })
          .catch(function () {
            showStatus("Could not reach LAN bridge. Confirm your phone is on the same Wi-Fi network.", false);
            submitBtn.disabled = false;
            submitBtn.textContent = "Approve TV";
          });
      });
    })();
  </script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Bridge Server Factory
// ---------------------------------------------------------------------------

/**
 * Strict raw-socket loopback check (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`).
 * Never trusts proxy headers like `X-Forwarded-For`.
 * @param {string} rawIp
 * @returns {boolean}
 */
export function isStrictLoopbackSocketIp(rawIp) {
  if (typeof rawIp !== "string") return false;
  const s = rawIp.trim().toLowerCase();
  return s === "127.0.0.1" || s === "::1" || s === "::ffff:127.0.0.1";
}

/**
 * Validates that a `Host` header points strictly to a local loopback name/IP
 * (protects admin routes against DNS rebinding attacks).
 * @param {string | undefined} hostHeader
 * @returns {boolean}
 */
export function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== "string") return true;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return true;
  if (trimmed.startsWith("[")) {
    return /^\[::1\](?::\d{1,5})?$/.test(trimmed);
  }
  const hostname = trimmed.split(":")[0];
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

/**
 * Validates that an `Origin` header (when present on browser mutations) is strictly loopback.
 * @param {string | undefined} originHeader
 * @returns {boolean}
 */
export function isLoopbackOriginHeader(originHeader) {
  if (!originHeader || typeof originHeader !== "string") return true;
  try {
    const u = new URL(originHeader.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "[::1]" || h === "::1";
  } catch (_err) {
    return false;
  }
}

/**
 * Constant-time CSRF token check.
 * @param {string} provided
 * @param {string} expected
 * @returns {boolean}
 */
function timingSafeTokenEquals(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string" || !provided || !expected) {
    return false;
  }
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * @param {http.IncomingMessage} req
 * @param {number} [maxBytes]
 * @returns {Promise<Record<string, unknown>>}
 */
function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let total = 0;
    req.on("data", (/** @type {Buffer} */ chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch (_err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * @typedef {Object} BridgeServerOptions
 * @property {string} [listenHost]
 * @property {number} [listenPort]
 * @property {string} [upstreamTarget]
 * @property {string} [allowOrigin]
 * @property {string} [hostName]
 * @property {string} [tokenFilePath]
 * @property {number} [pairTtlSeconds]
 * @property {number} [pairMaxAttempts]
 * @property {number} [pingProbeTimeoutMs]
 * @property {() => number} [now]
 * @property {string} [certStoreDir]
 * @property {string} [wgtPath]
 * @property {string} [wgtCacheDir]
 * @property {string} [ipkPath]
 * @property {string} [ipkCacheDir]
 * @property {string} [webosKeysDir]
 * @property {string} [webClientDir]
 * @property {(ip: string, port: number, timeoutMs: number) => Promise<boolean>} [webosProbePortFn]
 * @property {(tvIp: string, opts?: any) => Promise<string>} [webosFetchKeyFn]
 * @property {(opts: any) => Promise<{ code: number, stdout: string, stderr: string }>} [webosSshRunner]
 * @property {(opts?: any) => Promise<any[]>} [discoverTvsFn]
 * @property {(ip: string, opts?: any) => Promise<any>} [probeTvFn]
 * @property {(opts: { host: string, port: number }) => any} [sdbSocketFactory]
 * @property {typeof https.request} [samsungHttpsRequest]
 * @property {typeof https.request} [githubHttpsRequest]
 * @property {import("./deployer/wgt-signer.mjs").Pkcs12Adapter} [p12Adapter]
 */

/**
 * Returns `true` when the bridge is executing inside a standalone packaged
 * executable (`@yao-pkg/pkg` or Node SEA) rather than a loose `.mjs`/`.cjs` script.
 * @returns {boolean}
 */
export function isPackagedExecutable() {
  const proc = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (process));
  const glob = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (globalThis));
  return Boolean(proc && proc.pkg) || Boolean(glob && glob.__CYNTHIA_PACKAGED__);
}

/**
 * Resolves the runtime base directory for locating optional `bridge-token.json`:
 *  - Inside a packaged `.exe`: `path.dirname(process.execPath)`
 *  - Inside a CJS bundle (`bridge.cjs`): `__dirname`
 *  - Inside a loose ESM `.mjs` script: `path.dirname(fileURLToPath(import.meta.url))`
 * @returns {string}
 */
export function resolveRuntimeDir() {
  if (isPackagedExecutable()) {
    return path.dirname(process.execPath);
  }
  if (typeof __dirname === "string" && __dirname) {
    return __dirname;
  }
  try {
    if (typeof import.meta !== "undefined" && import.meta.url) {
      return path.dirname(fileURLToPath(import.meta.url));
    }
  } catch (_err) {}
  return process.cwd();
}

/**
 * Returns `true` ONLY when an upstream Vibepollo hostname is safe for relaxing
 * self-signed TLS verification (loopback, RFC1918 private LAN, or Tailscale CGNAT).
 * Strictly returns `false` for public internet IPs, hostnames, and link-local IPs.
 * @param {string} hostname
 * @returns {boolean}
 */
export function isTrustedPrivateUpstreamHost(hostname) {
  if (typeof hostname !== "string") return false;
  const clean = hostname.trim().toLowerCase();
  return clean === "localhost" || isAllowedBridgeClientIp(clean);
}

/**
 * Formats a safe upstream error code/reason without leaking credentials.
 * @param {unknown} err
 * @returns {string}
 */
export function formatUpstreamError(err) {
  if (err && typeof err === "object" && "code" in err && typeof err.code === "string" && err.code) {
    return err.code;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return "UNKNOWN";
}

/**
 * Creates the Vibepollo LAN Bridge HTTP + WebSocket server instance.
 * @param {BridgeServerOptions} [options]
 */
export function createBridgeServer(options) {
  const opts = options || {};
  const listenHost = opts.listenHost || process.env.BRIDGE_HOST || "0.0.0.0";
  const listenPort = Number(opts.listenPort !== undefined ? opts.listenPort : process.env.BRIDGE_PORT || 47991);
  const pingProbeTimeoutMs =
    typeof opts.pingProbeTimeoutMs === "number" && opts.pingProbeTimeoutMs > 0
      ? opts.pingProbeTimeoutMs
      : 800;
  const upstreamRaw =
    opts.upstreamTarget ||
    process.env.VIBEPOLLO_TARGET ||
    process.env.VIBEPOLLO_URL ||
    "https://127.0.0.1:47990";
  const allowOrigin = opts.allowOrigin || process.env.BRIDGE_ALLOW_ORIGIN || "*";
  const hostName = opts.hostName || os.hostname();
  const runtimeDir = resolveRuntimeDir();
  const tokenFilePath =
    opts.tokenFilePath ||
    process.env.BRIDGE_TOKEN_FILE ||
    path.join(runtimeDir, "bridge-token.json");
  const certStore = createCertStore({ storeDir: opts.certStoreDir });
  const webosKeyStore = createWebOsKeyStore({ dir: opts.webosKeysDir });
  const adminCsrfToken = crypto.randomBytes(32).toString("base64url");
  /** @type {Array<{ tvIp: string, duid: string, deployedAt: string, autoPaired: boolean }>} */
  const deployedTvs = [];
  /** @type {Array<{ tvIp: string, appId: string, deployedAt: string, autoPaired: boolean }>} */
  const deployedWebOsTvs = [];

  const upstreamUrl = new URL(upstreamRaw);
  const isUpstreamHttps = upstreamUrl.protocol === "https:";
  const upstreamClient = isUpstreamHttps ? https : http;
  const upstreamPort = Number(upstreamUrl.port) || (isUpstreamHttps ? 443 : 80);
  const upstreamBasePath = upstreamUrl.pathname.replace(/\/+$/, "");

  // Relax self-signed TLS verification for loopback, RFC1918 private LAN, and Tailscale upstream Vibepollo hosts.
  const isTrustedPrivateUpstream = isTrustedPrivateUpstreamHost(upstreamUrl.hostname);

  const upstreamAgent = isUpstreamHttps
    ? new https.Agent({ keepAlive: true, rejectUnauthorized: !isTrustedPrivateUpstream })
    : new http.Agent({ keepAlive: true });

  const pairingStore = createPairingStore({
    ttlSeconds: opts.pairTtlSeconds,
    maxAttempts: opts.pairMaxAttempts,
    now: opts.now,
  });

  // Periodic background expiration sweep (unref'd so shutdown is never delayed).
  const sweepTimer = setInterval(() => {
    pairingStore.purgeExpired();
  }, 30000);
  if (typeof sweepTimer.unref === "function") {
    sweepTimer.unref();
  }

  function corsHeaders() {
    return {
      "Access-Control-Allow-Origin": allowOrigin,
      "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, X-CSRF-Token",
      "Access-Control-Expose-Headers": "Content-Type, Content-Length, Cache-Control",
      "Access-Control-Max-Age": "600",
    };
  }

  /**
   * @param {http.ServerResponse} res
   * @param {number} statusCode
   * @param {unknown} payload
   */
  function sendJson(res, statusCode, payload) {
    res.writeHead(statusCode, {
      ...corsHeaders(),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(payload));
  }

  /**
   * Sends a strict-loopback admin JSON response (NEVER attaches wildcard CORS).
   * @param {http.ServerResponse} res
   * @param {number} statusCode
   * @param {unknown} payload
   */
  function sendAdminJson(res, statusCode, payload) {
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
    res.end(JSON.stringify(payload));
  }

  /**
   * Enforces strict raw-socket loopback + Host/Origin validation + per-boot CSRF
   * on mutating admin routes. Returns `true` when allowed, or writes `403` and returns `false`.
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   * @returns {boolean}
   */
  function enforceStrictLoopbackAdmin(req, res) {
    const rawRemoteIp = (req.socket && req.socket.remoteAddress) || "";
    if (!isStrictLoopbackSocketIp(rawRemoteIp)) {
      sendAdminJson(res, 403, {
        ok: false,
        error: "Forbidden: Admin Dashboard and deployer endpoints are restricted strictly to local loopback (127.0.0.1 / ::1).",
        errorCode: "FORBIDDEN_ADMIN",
      });
      return false;
    }
    const hostHdr = typeof req.headers.host === "string" ? req.headers.host : undefined;
    if (!isLoopbackHostHeader(hostHdr)) {
      sendAdminJson(res, 403, {
        ok: false,
        error: "Forbidden: invalid Host header for loopback admin route.",
        errorCode: "FORBIDDEN_ADMIN",
      });
      return false;
    }
    const method = String(req.method || "GET").toUpperCase();
    if (method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE") {
      const originHdr = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
      if (!isLoopbackOriginHeader(originHdr)) {
        sendAdminJson(res, 403, {
          ok: false,
          error: "Forbidden: cross-origin request rejected on loopback admin route.",
          errorCode: "FORBIDDEN_ADMIN",
        });
        return false;
      }
      const rawCsrf = req.headers[ADMIN_CSRF_HEADER];
      const providedCsrf = Array.isArray(rawCsrf) ? rawCsrf[0] : String(rawCsrf || "");
      if (!timingSafeTokenEquals(providedCsrf, adminCsrfToken)) {
        sendAdminJson(res, 403, {
          ok: false,
          error: "Forbidden: missing or invalid X-Cynthia-CSRF token.",
          errorCode: "INVALID_CSRF",
        });
        return false;
      }
    }
    return true;
  }

  /**
   * @param {http.ServerResponse} res
   */
  function serveAdminDashboardHtml(res) {
    const html = renderAdminDashboardPage({
      hostName,
      listenPort,
      csrfToken: adminCsrfToken,
    });
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none';",
    });
    res.end(html);
  }

  /**
   * @param {http.IncomingMessage} _clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminStatus(_clientReq, clientRes) {
    const vibepollo = await probeUpstreamVibepollo().catch((err) => ({
      reachable: false,
      port: upstreamPort,
      reason: formatUpstreamError(err),
    }));
    const wgt = resolveUnsignedWgtInfo({
      runtimeDir,
      overridePath: opts.wgtPath,
      cacheDir: opts.wgtCacheDir,
    });
    const ipk = resolveIpkInfo({
      runtimeDir,
      overridePath: opts.ipkPath,
      cacheDir: opts.ipkCacheDir,
    });
    const certificates = certStore.getStatus();
    const hostLanIps = listLanIpv4s();
    const hasSavedHostToken = Boolean(loadSavedHostToken(tokenFilePath));

    sendAdminJson(clientRes, 200, {
      ok: true,
      hostname: hostName,
      port: listenPort,
      vibepollo,
      hostLanIps,
      wgt: {
        available: wgt.available,
        version: wgt.version,
        pkgId: wgt.pkgId,
        byteLength: wgt.byteLength,
        sha256: wgt.sha256,
        source: wgt.source,
        ...(wgt.reason ? { reason: wgt.reason } : {}),
      },
      ipk: {
        available: ipk.available,
        version: ipk.version,
        appId: ipk.appId,
        byteLength: ipk.byteLength,
        sha256: ipk.sha256,
        source: ipk.source,
        ...(ipk.reason ? { reason: ipk.reason } : {}),
      },
      webosPairedIps: webosKeyStore.listPairedIps(),
      certificates,
      hasSavedHostToken,
      deployedTvs,
      deployedWebOsTvs,
    });
  }

  /**
   * @param {http.IncomingMessage} _clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminWgtCheckUpdate(_clientReq, clientRes) {
    try {
      const current = resolveUnsignedWgtInfo({
        runtimeDir,
        overridePath: opts.wgtPath,
        cacheDir: opts.wgtCacheDir,
      });
      const result = await checkLatestWgtRelease({
        currentVersion: current.version,
        httpsRequest: opts.githubHttpsRequest,
      });
      sendAdminJson(clientRes, 200, result);
    } catch (err) {
      sendAdminJson(clientRes, 502, {
        ok: false,
        error: err instanceof Error ? err.message : "Failed to check GitHub Releases for updates.",
      });
    }
  }

  /**
   * @param {http.IncomingMessage} _clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminWgtApplyUpdate(_clientReq, clientRes) {
    try {
      const current = resolveUnsignedWgtInfo({
        runtimeDir,
        overridePath: opts.wgtPath,
        cacheDir: opts.wgtCacheDir,
      });
      const updated = await applyLatestWgtUpdate({
        currentVersion: current.version,
        cacheDir: opts.wgtCacheDir,
        httpsRequest: opts.githubHttpsRequest,
      });
      sendAdminJson(clientRes, 200, updated);
    } catch (err) {
      const anyErr = /** @type {Error & { code?: string }} */ (err);
      const isVerifyError =
        anyErr &&
        (anyErr.code === "WGT_SHA256_MISMATCH" ||
          anyErr.code === "WGT_INVALID_ARCHIVE" ||
          anyErr.code === "WGT_CHECKSUM_MISSING" ||
          anyErr.code === "UNTRUSTED_URL");
      sendAdminJson(clientRes, isVerifyError ? 422 : 502, {
        ok: false,
        errorCode: (anyErr && anyErr.code) || "WGT_UPDATE_FAILED",
        error: anyErr && anyErr.message ? anyErr.message : "Failed to apply .wgt update.",
      });
    }
  }

  /**
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminTvsScan(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body = {};
    try {
      body = await readJsonBody(clientReq, MAX_JSON_BODY_BYTES);
    } catch (_err) {}
    const hostLanIps = listLanIpv4s().map((x) => x.address);
    const discoverFn = opts.discoverTvsFn || discoverSamsungTvs;
    const tvs = await discoverFn({
      explicitIps: Array.isArray(body.explicitIps) ? body.explicitIps : undefined,
      hostLanIps,
    });
    sendAdminJson(clientRes, 200, { ok: true, hostLanIps, tvs });
  }

  /**
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminTvsProbe(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq, MAX_JSON_BODY_BYTES);
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      });
      return;
    }
    const ip = typeof body.ip === "string" ? body.ip.trim() : "";
    if (!isPrivateOrLoopbackIpv4(ip)) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: "Invalid TV IPv4 address (only RFC1918 LAN, Tailscale, or loopback IPs are allowed).",
      });
      return;
    }
    const hostLanIps = listLanIpv4s().map((x) => x.address);
    const probeFn = opts.probeTvFn || probeSamsungTv;
    const tv = await probeFn(ip, { hostLanIps });
    if (!tv) {
      sendAdminJson(clientRes, 404, {
        ok: false,
        error: `No Samsung TV responded on ${ip}:8001/api/v2/. Confirm the TV is powered on and on the same network.`,
      });
      return;
    }
    sendAdminJson(clientRes, 200, { ok: true, tv });
  }

  /**
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminCertsOAuthIssue(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq, MAX_ADMIN_JSON_BODY_BYTES);
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      });
      return;
    }
    try {
      const status = await certStore.issueWithSamsungOAuth({
        accessToken: typeof body.accessToken === "string" ? body.accessToken : "",
        userId: typeof body.userId === "string" ? body.userId : "",
        email: typeof body.email === "string" ? body.email : undefined,
        authorName: typeof body.authorName === "string" ? body.authorName : undefined,
        duids: Array.isArray(body.duids) ? /** @type {string[]} */ (body.duids) : [],
        httpsRequest: opts.samsungHttpsRequest,
      });
      sendAdminJson(clientRes, 200, { ok: true, status });
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Samsung certificate issuance failed.",
      });
    }
  }

  /**
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminCertsImport(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq, MAX_ADMIN_JSON_BODY_BYTES);
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      });
      return;
    }
    try {
      const mode = typeof body.mode === "string" ? body.mode.trim().toLowerCase() : "pem";
      const knownDuids = Array.isArray(body.knownDuids)
        ? /** @type {string[]} */ (body.knownDuids)
        : [];
      const preserveExistingAuthor = body.preserveExistingAuthor !== false;
      let status;
      if (mode === "p12") {
        const distB64 = typeof body.distributorP12Base64 === "string" ? body.distributorP12Base64.trim() : "";
        if (!distB64) {
          throw new Error("Distributor .p12 file is required.");
        }
        const authorB64 = typeof body.authorP12Base64 === "string" ? body.authorP12Base64.trim() : "";
        status = await certStore.importPkcs12Credentials({
          authorP12: authorB64 ? Buffer.from(authorB64, "base64") : undefined,
          authorPassword: typeof body.authorPassword === "string" ? body.authorPassword : "",
          distributorP12: Buffer.from(distB64, "base64"),
          distributorPassword:
            typeof body.distributorPassword === "string" ? body.distributorPassword : "",
          knownDuids,
          preserveExistingAuthor,
          p12Adapter: opts.p12Adapter,
        });
      } else {
        status = certStore.importPemCredentials({
          authorKeyPem: typeof body.authorKeyPem === "string" ? body.authorKeyPem : undefined,
          authorCertPem: typeof body.authorCertPem === "string" ? body.authorCertPem : undefined,
          distributorKeyPem:
            typeof body.distributorKeyPem === "string" ? body.distributorKeyPem : "",
          distributorCertPem:
            typeof body.distributorCertPem === "string" ? body.distributorCertPem : "",
          knownDuids,
          preserveExistingAuthor,
        });
      }
      sendAdminJson(clientRes, 200, { ok: true, status });
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Certificate import failed.",
      });
    }
  }

  /**
   * Streams real-time SSE (`text/event-stream`) deploy progress for a Samsung TV.
   * Never logs or emits API tokens, Vibepollo passwords, or private keys!
   *
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminDeploy(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq, MAX_JSON_BODY_BYTES);
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      });
      return;
    }

    const tvIp = typeof body.tvIp === "string" ? body.tvIp.trim() : "";
    if (!isPrivateOrLoopbackIpv4(tvIp)) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: "Invalid tvIp: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.",
      });
      return;
    }

    const wgtInfo = resolveUnsignedWgtInfo({
      runtimeDir,
      overridePath: opts.wgtPath,
      cacheDir: opts.wgtCacheDir,
    });
    if (!wgtInfo.available || !wgtInfo.path) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: wgtInfo.reason || "Unsigned CynthiaTizen.wgt not found.",
      });
      return;
    }

    const autoPair = body.autoPair !== false;
    const lanAddrs = listLanIpv4s();
    const requestedLanIp = typeof body.lanIp === "string" ? body.lanIp.trim() : "";
    const effectiveLanIp =
      requestedLanIp && isPrivateOrLoopbackIpv4(requestedLanIp)
        ? requestedLanIp
        : lanAddrs.length > 0
          ? lanAddrs[0].address
          : "127.0.0.1";

    /** @type {import("@cynthia/core").BootstrapHostPayload | null} */
    let bootstrapHost = null;
    if (autoPair) {
      let resolvedToken = loadSavedHostToken(tokenFilePath);
      const authMode = typeof body.authMode === "string" ? body.authMode.trim() : "";

      if (authMode === "token" && typeof body.apiToken === "string" && body.apiToken.trim()) {
        const candidate = body.apiToken.trim();
        const check = await validateTokenAgainstVibepollo(candidate);
        if (!check.ok) {
          sendAdminJson(clientRes, 401, {
            ok: false,
            error: check.error || "Vibepollo rejected the supplied API token.",
          });
          return;
        }
        resolvedToken = candidate;
      } else if (
        authMode === "credentials" &&
        typeof body.username === "string" &&
        typeof body.password === "string"
      ) {
        const minted = await mintScopedTokenWithCredentials(
          body.username.trim(),
          body.password
        );
        if (!minted.ok || !minted.token) {
          sendAdminJson(clientRes, minted.unreachable ? 502 : 401, {
            ok: false,
            error: minted.error || "Could not mint Vibepollo API token.",
          });
          return;
        }
        resolvedToken = minted.token;
      } else if (!resolvedToken && typeof body.apiToken === "string" && body.apiToken.trim()) {
        const candidate = body.apiToken.trim();
        const check = await validateTokenAgainstVibepollo(candidate);
        if (!check.ok) {
          sendAdminJson(clientRes, 401, {
            ok: false,
            error: check.error || "Vibepollo rejected the supplied API token.",
          });
          return;
        }
        resolvedToken = candidate;
      }

      if (!resolvedToken) {
        sendAdminJson(clientRes, 400, {
          ok: false,
          errorCode: "AUTO_PAIR_CREDENTIALS_REQUIRED",
          error:
            "Auto-Pair requires a saved host token (bridge-token.json), Vibepollo admin credentials, or a scoped API token.",
        });
        return;
      }

      const bridgeBaseUrl = `http://${effectiveLanIp}:${listenPort}`;
      bootstrapHost = {
        version: 1,
        id: `vp:${bridgeBaseUrl.toLowerCase()}`,
        name:
          (typeof body.hostName === "string" && body.hostName.trim()) || hostName || "Vibepollo PC",
        backend: "vibepollo_native",
        baseUrl: bridgeBaseUrl,
        apiToken: resolvedToken,
        createdAt: new Date().toISOString(),
      };
    }

    // Begin SSE (`text/event-stream`) live progress stream
    clientRes.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });

    /** @param {unknown} ev */
    const writeSse = (ev) => {
      try {
        clientRes.write(`event: progress\ndata: ${JSON.stringify(ev)}\n\n`);
      } catch (_err) {}
    };

    try {
      const unsignedWgt = fs.readFileSync(wgtInfo.path);
      const result = await deployWgtToSamsungTv({
        tvIp,
        sdbPort: typeof body.sdbPort === "number" ? body.sdbPort : undefined,
        unsignedWgt,
        pkgId: (typeof body.pkgId === "string" && body.pkgId.trim()) || wgtInfo.pkgId,
        bootstrapHost,
        socketFactory: opts.sdbSocketFactory,
        resolveCredentialsForDuid: async (duid) => {
          const lookup = certStore.getCredentialsForDuid(duid);
          if (!lookup.ok || !lookup.author || !lookup.distributor) {
            /** @type {Error & { code?: string, duid?: string, nextDuids?: string[] }} */
            const certErr = new Error(
              lookup.status === "needs_distributor_duid_update"
                ? `TV DUID ${duid} is not yet in your Distributor certificate. Re-issue your Distributor certificate to cover [${(lookup.nextDuids || [duid]).join(", ")}] — your Author certificate will stay untouched.`
                : lookup.status === "certificate_expired"
                  ? "Samsung signing certificate has expired. Re-issue or import an updated certificate in the Certificate Wizard."
                  : "Samsung signing certificates are not configured yet. Complete the Certificate Wizard first."
            );
            certErr.code =
              lookup.status === "needs_distributor_duid_update"
                ? "NEEDS_DISTRIBUTOR_DUID_UPDATE"
                : lookup.status === "certificate_expired"
                  ? "CERTIFICATE_EXPIRED"
                  : "MISSING_CERTIFICATES";
            certErr.duid = duid;
            certErr.nextDuids = lookup.nextDuids;
            throw certErr;
          }
          return {
            author: lookup.author,
            distributor: lookup.distributor,
          };
        },
        onProgress: (ev) => {
          writeSse(ev);
        },
      });

      const existingIdx = deployedTvs.findIndex((t) => t.tvIp === tvIp);
      const record = {
        tvIp,
        duid: result.duid,
        deployedAt: new Date().toISOString(),
        autoPaired: result.injectedBootstrap,
      };
      if (existingIdx >= 0) deployedTvs[existingIdx] = record;
      else deployedTvs.push(record);
    } catch (_err) {
      // `deployWgtToSamsungTv` already emits the enriched `error` event (including `duid`/`nextDuids`) via `onProgress`.
    } finally {
      clientRes.end();
    }
  }

  /**
   * Scans local RFC1918 subnet(s) for LG webOS Developer Mode TVs/Monitors (:9922 / :9991).
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminWebOsScan(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body = {};
    try {
      body = await readJsonBody(clientReq, MAX_JSON_BODY_BYTES);
    } catch (_err) {}
    const tvs = await discoverWebOsTvs({
      pairedIps: webosKeyStore.listPairedIps(),
      subnets: Array.isArray(body.subnets) ? body.subnets : undefined,
      probePortFn: opts.webosProbePortFn,
    });
    sendAdminJson(clientRes, 200, { ok: true, tvs });
  }

  /**
   * Probes a single private LAN IP for LG webOS Developer Mode (:9922 / :9991).
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminWebOsProbe(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq, MAX_JSON_BODY_BYTES);
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      });
      return;
    }
    const ip = typeof body.ip === "string" ? body.ip.trim() : "";
    if (!isPrivateOrLoopbackIpv4(ip)) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: "Invalid ip: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.",
      });
      return;
    }
    const tv = await probeWebOsTv(ip, {
      paired: webosKeyStore.hasKey(ip),
      probePortFn: opts.webosProbePortFn,
    });
    sendAdminJson(clientRes, 200, { ok: true, tv });
  }

  /**
   * Pairs an LG webOS TV by fetching :9991/webos_rsa and decrypting with the Developer Mode passphrase.
   * Never logs or returns key material or passphrases.
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminWebOsPair(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq, MAX_JSON_BODY_BYTES);
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      });
      return;
    }
    const tvIp = typeof body.tvIp === "string" ? body.tvIp.trim() : "";
    if (!isPrivateOrLoopbackIpv4(tvIp)) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: "Invalid tvIp: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.",
      });
      return;
    }
    const passphrase = typeof body.passphrase === "string" ? body.passphrase.trim() : "";
    if (!passphrase) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        errorCode: "WEBOS_PASSPHRASE_REQUIRED",
        error: "Developer Mode Passphrase is required to pair an LG webOS TV.",
      });
      return;
    }
    try {
      await pairWebOsTv({
        tvIp,
        passphrase,
        keyStore: webosKeyStore,
        keyServerPort: typeof body.keyServerPort === "number" ? body.keyServerPort : undefined,
        fetchKeyFn: opts.webosFetchKeyFn,
      });
      sendAdminJson(clientRes, 200, { ok: true, tvIp, paired: true });
    } catch (err) {
      const anyErr = /** @type {Error & { code?: string }} */ (err);
      sendAdminJson(clientRes, anyErr && anyErr.code === "INVALID_PASSPHRASE" ? 401 : 502, {
        ok: false,
        errorCode: (anyErr && anyErr.code) || "WEBOS_PAIR_FAILED",
        error: anyErr && anyErr.message ? anyErr.message : "LG webOS Auto-Pair failed.",
      });
    }
  }

  /**
   * Streams real-time SSE (`text/event-stream`) deploy progress for an LG webOS TV / Smart Monitor.
   * Never logs passphrases, SSH keys, API tokens, or Vibepollo passwords.
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handleAdminWebOsDeploy(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq, MAX_JSON_BODY_BYTES);
    } catch (err) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: err instanceof Error ? err.message : "Invalid JSON",
      });
      return;
    }

    const tvIp = typeof body.tvIp === "string" ? body.tvIp.trim() : "";
    if (!isPrivateOrLoopbackIpv4(tvIp)) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: "Invalid tvIp: only RFC1918 LAN, Tailscale, or loopback IPs are allowed.",
      });
      return;
    }

    const ipkInfo = resolveIpkInfo({
      runtimeDir,
      overridePath: opts.ipkPath,
      cacheDir: opts.ipkCacheDir,
    });
    if (!ipkInfo.available || !ipkInfo.path) {
      sendAdminJson(clientRes, 400, {
        ok: false,
        error: ipkInfo.reason || "CynthiaWebOS.ipk not found.",
      });
      return;
    }

    const autoPair = body.autoPair !== false;
    const lanAddrs = listLanIpv4s();
    const requestedLanIp = typeof body.lanIp === "string" ? body.lanIp.trim() : "";
    const effectiveLanIp =
      requestedLanIp && isPrivateOrLoopbackIpv4(requestedLanIp)
        ? requestedLanIp
        : lanAddrs.length > 0
          ? lanAddrs[0].address
          : "127.0.0.1";

    /** @type {import("@cynthia/core").BootstrapHostPayload | null} */
    let bootstrapHost = null;
    if (autoPair) {
      let resolvedToken = loadSavedHostToken(tokenFilePath);
      const authMode = typeof body.authMode === "string" ? body.authMode.trim() : "";

      if (authMode === "token" && typeof body.apiToken === "string" && body.apiToken.trim()) {
        const candidate = body.apiToken.trim();
        const check = await validateTokenAgainstVibepollo(candidate);
        if (!check.ok) {
          sendAdminJson(clientRes, 401, {
            ok: false,
            error: check.error || "Vibepollo rejected the supplied API token.",
          });
          return;
        }
        resolvedToken = candidate;
      } else if (
        authMode === "credentials" &&
        typeof body.username === "string" &&
        typeof body.password === "string"
      ) {
        const minted = await mintScopedTokenWithCredentials(
          body.username.trim(),
          body.password
        );
        if (!minted.ok || !minted.token) {
          sendAdminJson(clientRes, minted.unreachable ? 502 : 401, {
            ok: false,
            error: minted.error || "Could not mint Vibepollo API token.",
          });
          return;
        }
        resolvedToken = minted.token;
      } else if (!resolvedToken && typeof body.apiToken === "string" && body.apiToken.trim()) {
        const candidate = body.apiToken.trim();
        const check = await validateTokenAgainstVibepollo(candidate);
        if (!check.ok) {
          sendAdminJson(clientRes, 401, {
            ok: false,
            error: check.error || "Vibepollo rejected the supplied API token.",
          });
          return;
        }
        resolvedToken = candidate;
      }

      if (!resolvedToken) {
        sendAdminJson(clientRes, 400, {
          ok: false,
          errorCode: "AUTO_PAIR_CREDENTIALS_REQUIRED",
          error:
            "Auto-Pair requires a saved host token (bridge-token.json), Vibepollo admin credentials, or a scoped API token.",
        });
        return;
      }

      const bridgeBaseUrl = `http://${effectiveLanIp}:${listenPort}`;
      bootstrapHost = {
        version: 1,
        id: `vp:${bridgeBaseUrl.toLowerCase()}`,
        name:
          (typeof body.hostName === "string" && body.hostName.trim()) || hostName || "Vibepollo PC",
        backend: "vibepollo_native",
        baseUrl: bridgeBaseUrl,
        apiToken: resolvedToken,
        createdAt: new Date().toISOString(),
      };
    }

    clientRes.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store",
      Connection: "keep-alive",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });

    /** @param {unknown} ev */
    const writeSse = (ev) => {
      try {
        clientRes.write(`event: progress\ndata: ${JSON.stringify(ev)}\n\n`);
      } catch (_err) {}
    };

    try {
      const ipkBuffer = fs.readFileSync(ipkInfo.path);
      const result = await deployIpkToWebOsTv({
        tvIp,
        sshPort: typeof body.sshPort === "number" ? body.sshPort : undefined,
        keyServerPort: typeof body.keyServerPort === "number" ? body.keyServerPort : undefined,
        passphrase: typeof body.passphrase === "string" ? body.passphrase : undefined,
        ipkBuffer,
        bootstrapHost,
        launchAfterInstall: body.launchAfterInstall !== false,
        keyStore: webosKeyStore,
        fetchKeyFn: opts.webosFetchKeyFn,
        sshRunner: opts.webosSshRunner,
        onProgress: (ev) => writeSse(ev),
      });

      const existingIdx = deployedWebOsTvs.findIndex((t) => t.tvIp === tvIp);
      const record = {
        tvIp,
        appId: result.appId,
        deployedAt: new Date().toISOString(),
        autoPaired: result.injectedBootstrap,
      };
      if (existingIdx >= 0) deployedWebOsTvs[existingIdx] = record;
      else deployedWebOsTvs.push(record);
    } catch (_err) {
      // `deployIpkToWebOsTv` already emitted the structured error event via `onProgress`.
    } finally {
      clientRes.end();
    }
  }

  /**
   * Fast, timeout-bounded (~800ms) local upstream reachability probe against
   * Vibepollo (`https://127.0.0.1:47990`) for split Bridge-vs-Vibepollo health.
   * Any HTTP status (200/401/403/404) proves Vibepollo is listening and reachable.
   * @returns {Promise<import("@cynthia/core").BridgeVibepolloHealth>}
   */
  function probeUpstreamVibepollo() {
    return new Promise((resolve) => {
      let settled = false;
      /** @param {import("@cynthia/core").BridgeVibepolloHealth} result */
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };

      const req = upstreamClient.request(
        {
          hostname: upstreamUrl.hostname,
          port: upstreamPort,
          path: `${upstreamBasePath}/api/session/status`,
          method: "GET",
          headers: {
            Host: `${upstreamUrl.hostname}:${upstreamPort}`,
            Accept: "application/json",
          },
          agent: upstreamAgent,
          timeout: pingProbeTimeoutMs,
          ...(isUpstreamHttps ? { rejectUnauthorized: !isTrustedPrivateUpstream } : {}),
        },
        (res) => {
          if (typeof res.resume === "function") {
            res.resume();
          }
          finish({
            reachable: true,
            port: upstreamPort,
            statusCode: typeof res.statusCode === "number" ? res.statusCode : 200,
          });
        }
      );

      const timer = setTimeout(() => {
        if (typeof req.destroy === "function") {
          try {
            req.destroy();
          } catch (_err) {}
        }
        finish({
          reachable: false,
          port: upstreamPort,
          reason: "TIMEOUT",
        });
      }, pingProbeTimeoutMs);
      if (typeof timer.unref === "function") {
        timer.unref();
      }

      req.on("timeout", () => {
        if (typeof req.destroy === "function") {
          try {
            req.destroy();
          } catch (_err) {}
        }
        finish({
          reachable: false,
          port: upstreamPort,
          reason: "TIMEOUT",
        });
      });

      req.on("error", (err) => {
        finish({
          reachable: false,
          port: upstreamPort,
          reason: formatUpstreamError(err),
        });
      });

      req.end();
    });
  }

  /**
   * Performs a direct JSON/HTTP request against upstream Vibepollo without logging secrets.
   * @param {{ method: string; reqPath: string; headers?: Record<string, string>; body?: string }} reqOpts
   * @returns {Promise<{ statusCode: number; bodyText: string }>}
   */
  function upstreamRequest(reqOpts) {
    return new Promise((resolve, reject) => {
      /** @type {Record<string, string>} */
      const headers = {
        Host: `${upstreamUrl.hostname}:${upstreamPort}`,
        Accept: "application/json",
        ...(reqOpts.headers || {}),
      };
      if (reqOpts.body !== undefined) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = String(Buffer.byteLength(reqOpts.body, "utf8"));
      }
      const req = upstreamClient.request(
        {
          hostname: upstreamUrl.hostname,
          port: upstreamPort,
          path: `${upstreamBasePath}${reqOpts.reqPath}`,
          method: reqOpts.method,
          headers,
          agent: upstreamAgent,
          ...(isUpstreamHttps ? { rejectUnauthorized: !isTrustedPrivateUpstream } : {}),
          timeout: 8000,
        },
        (res) => {
          /** @type {Buffer[]} */
          const chunks = [];
          res.on("data", (/** @type {Buffer} */ c) => chunks.push(c));
          res.on("end", () => {
            resolve({
              statusCode: res.statusCode || 502,
              bodyText: Buffer.concat(chunks).toString("utf8"),
            });
          });
        }
      );
      req.on("timeout", () => {
        req.destroy(new Error("Upstream Vibepollo request timed out"));
      });
      req.on("error", reject);
      if (reqOpts.body !== undefined) {
        req.write(reqOpts.body);
      }
      req.end();
    });
  }

  /**
   * Validates a Vibepollo Bearer API token live against `GET /api/apps`.
   * @param {string} token
   * @returns {Promise<{ ok: boolean; error?: string; unreachable?: boolean }>}
   */
  async function validateTokenAgainstVibepollo(token) {
    const clean = typeof token === "string" ? token.trim() : "";
    if (!clean) {
      return { ok: false, error: "Token cannot be empty." };
    }
    try {
      const res = await upstreamRequest({
        method: "GET",
        reqPath: "/api/apps",
        headers: { Authorization: `Bearer ${clean}` },
      });
      if (res.statusCode >= 200 && res.statusCode < 300) {
        return { ok: true };
      }
      if (res.statusCode === 401 || res.statusCode === 403) {
        return { ok: false, error: "Vibepollo rejected that token (unauthorized or missing /api/apps scope)." };
      }
      return { ok: false, error: `Vibepollo returned HTTP ${res.statusCode} while verifying token.` };
    } catch (err) {
      const reason = formatUpstreamError(err);
      console.error(`[bridge] Vibepollo token verification failed against ${upstreamUrl.hostname}:${upstreamPort} (${reason})`);
      return { ok: false, unreachable: true, error: `Could not reach Vibepollo host to verify token (${reason}).` };
    }
  }

  /**
   * Mints a fresh least-privilege scoped API token from local Vibepollo using
   * admin username/password (`Authorization: Basic` against `POST /api/token`).
   * @param {string} username
   * @param {string} password
   * @returns {Promise<{ ok: boolean; token?: string; error?: string; unreachable?: boolean }>}
   */
  async function mintScopedTokenWithCredentials(username, password) {
    if (!username || !password) {
      return { ok: false, error: "Username and password are required." };
    }
    const basicAuth = "Basic " + Buffer.from(`${username}:${password}`, "utf8").toString("base64");
    try {
      const res = await upstreamRequest({
        method: "POST",
        reqPath: "/api/token",
        headers: { Authorization: basicAuth },
        body: JSON.stringify({ scopes: VIBEPOLLO_CLIENT_SCOPES }),
      });
      if (res.statusCode === 401 || res.statusCode === 403) {
        return { ok: false, error: "Invalid Vibepollo username or password." };
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        return { ok: false, error: `Vibepollo refused token creation (HTTP ${res.statusCode}).` };
      }
      let parsed = null;
      try {
        parsed = JSON.parse(res.bodyText);
      } catch (_err) {
        return { ok: false, error: "Vibepollo returned a non-JSON response from /api/token." };
      }
      if (parsed && typeof parsed.token === "string" && parsed.token.trim()) {
        return { ok: true, token: parsed.token.trim() };
      }
      return {
        ok: false,
        error: (parsed && typeof parsed.error === "string" && parsed.error) || "Vibepollo did not return a token.",
      };
    } catch (err) {
      const reason = formatUpstreamError(err);
      console.error(`[bridge] Vibepollo token mint failed against ${upstreamUrl.hostname}:${upstreamPort} (${reason})`);
      return { ok: false, unreachable: true, error: `Could not reach Vibepollo host to mint token (${reason}).` };
    }
  }

  /**
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handlePairStart(clientReq, clientRes) {
    /** @type {import("@cynthia/core").PairStartRequest} */
    let body = {};
    try {
      body = /** @type {import("@cynthia/core").PairStartRequest} */ (await readJsonBody(clientReq));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid request";
      sendJson(clientRes, 400, { ok: false, error: msg });
      return;
    }
    const created = pairingStore.startSession(body);
    const publicBaseUrl = resolveBridgePublicBaseUrl(clientReq, listenPort);
    const urls = buildPairUrls(publicBaseUrl, created.pin);
    const hasSavedHostToken = Boolean(loadSavedHostToken(tokenFilePath));

    /** @type {import("@cynthia/core").PairStartResponse} */
    const response = {
      deviceCode: created.deviceCode,
      pin: created.pin,
      expiresIn: created.expiresIn,
      pollIntervalMs: PAIR_POLL_INTERVAL_MS,
      hostName,
      verificationUrl: urls.verificationUrl,
      verificationUrlComplete: urls.verificationUrlComplete,
      hasSavedHostToken,
    };
    sendJson(clientRes, 200, response);
  }

  /**
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handlePairPoll(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let body;
    try {
      body = await readJsonBody(clientReq);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid request";
      sendJson(clientRes, 400, { ok: false, error: msg });
      return;
    }
    const result = pairingStore.pollSession(
      body && typeof body.deviceCode === "string" ? body.deviceCode : "",
      hostName
    );
    sendJson(clientRes, 200, result);
  }

  /**
   * @param {http.IncomingMessage} clientReq
   * @param {http.ServerResponse} clientRes
   */
  async function handlePairApprove(clientReq, clientRes) {
    /** @type {Record<string, unknown>} */
    let rawBody;
    try {
      rawBody = await readJsonBody(clientReq);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid request";
      /** @type {import("@cynthia/core").PairApproveResponse} */
      const errResp = { ok: false, error: msg, errorCode: "INVALID_PIN" };
      sendJson(clientRes, 400, errResp);
      return;
    }

    const pin = normalizePairPin(rawBody.pin);
    if (!pin) {
      const guess = pairingStore.recordInvalidPinGuess();
      /** @type {import("@cynthia/core").PairApproveResponse} */
      const resp = guess.locked
        ? {
          ok: false,
          error: "Too many failed attempts. Refresh the pairing code on your TV.",
          errorCode: "LOCKED",
          attemptsRemaining: 0,
        }
        : {
          ok: false,
          error: "PIN must be exactly 4 digits.",
          errorCode: "INVALID_PIN",
          attemptsRemaining: guess.attemptsRemaining,
        };
      sendJson(clientRes, guess.locked ? 429 : 400, resp);
      return;
    }

    const session = pairingStore.findSessionByPin(pin);
    if (!session) {
      const guess = pairingStore.recordInvalidPinGuess();
      /** @type {import("@cynthia/core").PairApproveResponse} */
      const resp = guess.locked
        ? {
          ok: false,
          error: "Too many failed PIN attempts. Refresh the pairing code on your TV.",
          errorCode: "LOCKED",
          attemptsRemaining: 0,
        }
        : {
          ok: false,
          error: "Invalid or expired PIN code.",
          errorCode: "INVALID_PIN",
          attemptsRemaining: guess.attemptsRemaining,
        };
      sendJson(clientRes, guess.locked ? 429 : 400, resp);
      return;
    }

    if (session.status === "locked") {
      /** @type {import("@cynthia/core").PairApproveResponse} */
      const resp = {
        ok: false,
        error: "Pairing session is locked. Refresh the code on your TV.",
        errorCode: "LOCKED",
        attemptsRemaining: 0,
      };
      sendJson(clientRes, 429, resp);
      return;
    }

    if (session.status === "approved") {
      /** @type {import("@cynthia/core").PairApproveResponse} */
      const resp = {
        ok: false,
        error: "This PIN has already been approved.",
        errorCode: "EXPIRED",
      };
      sendJson(clientRes, 409, resp);
      return;
    }

    const mode = typeof rawBody.mode === "string" ? rawBody.mode : "";
    let resolvedToken = "";
    let authError = "";
    let upstreamUnreachable = false;

    if (mode === "credentials") {
      const username = typeof rawBody.username === "string" ? rawBody.username.trim() : "";
      const password = typeof rawBody.password === "string" ? rawBody.password : "";
      const minted = await mintScopedTokenWithCredentials(username, password);
      if (minted.ok && minted.token) {
        resolvedToken = minted.token;
      } else {
        authError = minted.error || "Vibepollo admin authentication failed.";
        upstreamUnreachable = Boolean(minted.unreachable);
      }
    } else if (mode === "token") {
      const candidateToken = typeof rawBody.token === "string" ? rawBody.token.trim() : "";
      const check = await validateTokenAgainstVibepollo(candidateToken);
      if (check.ok) {
        resolvedToken = candidateToken;
      } else {
        authError = check.error || "Token validation failed.";
        upstreamUnreachable = Boolean(check.unreachable);
      }
    } else if (mode === "saved") {
      const savedToken = loadSavedHostToken(tokenFilePath);
      if (!savedToken) {
        authError = "No saved host token configured on this PC (set VIBEPOLLO_BRIDGE_TOKEN or bridge-token.json).";
      } else {
        const check = await validateTokenAgainstVibepollo(savedToken);
        if (check.ok) {
          resolvedToken = savedToken;
        } else {
          authError = check.error || "Saved host token was rejected by Vibepollo.";
          upstreamUnreachable = Boolean(check.unreachable);
        }
      }
    } else {
      authError = "Unsupported approval mode. Expected 'credentials', 'token', or 'saved'.";
    }

    if (!resolvedToken) {
      // Do not burn the user's 5 PIN attempts if upstream Vibepollo was simply unreachable.
      if (upstreamUnreachable) {
        const rem = Math.max(0, (Number(opts.pairMaxAttempts) || PAIR_MAX_PIN_ATTEMPTS) - session.failedAttempts);
        /** @type {import("@cynthia/core").PairApproveResponse} */
        const resp = {
          ok: false,
          error: authError,
          errorCode: "AUTH_FAILED",
          attemptsRemaining: rem,
        };
        sendJson(clientRes, 502, resp);
        return;
      }

      const fail = pairingStore.recordSessionAuthFailure(session);
      /** @type {import("@cynthia/core").PairApproveResponse} */
      const resp = fail.locked
        ? {
          ok: false,
          error: "Too many failed attempts. Refresh the pairing code on your TV.",
          errorCode: "LOCKED",
          attemptsRemaining: 0,
        }
        : {
          ok: false,
          error: authError,
          errorCode: "AUTH_FAILED",
          attemptsRemaining: fail.attemptsRemaining,
        };
      sendJson(clientRes, fail.locked ? 429 : 401, resp);
      return;
    }

    pairingStore.approveSession(session, resolvedToken);
    /** @type {import("@cynthia/core").PairApproveResponse} */
    const successResp = {
      ok: true,
      deviceName: session.deviceName,
      hostName,
    };
    sendJson(clientRes, 200, successResp);
  }

  const server = http.createServer((clientReq, clientRes) => {
    const remoteIp = (clientReq.socket && clientReq.socket.remoteAddress) || "";
    const cors = corsHeaders();

    // Enforce strict local/private network allowlist BEFORE touching any route or state.
    if (!isAllowedBridgeClientIp(remoteIp)) {
      /** @type {import("@cynthia/core").PairApproveResponse} */
      const forbidden = {
        ok: false,
        error: "Forbidden: bridge access is restricted to local LAN, loopback, and Tailscale networks.",
        errorCode: "FORBIDDEN_NETWORK",
      };
      sendJson(clientRes, 403, forbidden);
      return;
    }

    // Handle CORS preflight immediately without forwarding to Vibepollo.
    if (clientReq.method === "OPTIONS") {
      clientRes.writeHead(204, cors);
      clientRes.end();
      return;
    }

    const reqUrl = new URL(clientReq.url || "/", "http://127.0.0.1");
    const reqPath = reqUrl.pathname;

    // -----------------------------------------------------------------------
    // Strict Loopback Admin Dashboard & Deployer API (127.0.0.1 / ::1 ONLY)
    // -----------------------------------------------------------------------
    const acceptHeader = String(clientReq.headers.accept || "").toLowerCase();
    const isRootBrowserRequest =
      reqPath === "/" && clientReq.method === "GET" && acceptHeader.includes("text/html");
    const isAdminRoute =
      reqPath === "/admin" ||
      reqPath === ADMIN_DASHBOARD_PATH ||
      reqPath.startsWith(`${ADMIN_DASHBOARD_PATH}/`) ||
      reqPath.startsWith("/admin/") ||
      isRootBrowserRequest;

    if (isAdminRoute) {
      if (!enforceStrictLoopbackAdmin(clientReq, clientRes)) {
        return;
      }

      if (
        (reqPath === "/" || reqPath === "/admin" || reqPath === ADMIN_DASHBOARD_PATH) &&
        clientReq.method === "GET"
      ) {
        serveAdminDashboardHtml(clientRes);
        return;
      }
      if (reqPath === ADMIN_STATUS_PATH && clientReq.method === "GET") {
        handleAdminStatus(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "Failed to gather admin status." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_TVS_SCAN_PATH && clientReq.method === "POST") {
        handleAdminTvsScan(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "Samsung TV LAN scan failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_TVS_PROBE_PATH && clientReq.method === "POST") {
        handleAdminTvsProbe(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "Samsung TV probe failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_CERTS_OAUTH_URL_PATH && clientReq.method === "GET") {
        const stateToken = crypto.randomBytes(16).toString("hex");
        sendAdminJson(clientRes, 200, {
          ok: true,
          state: stateToken,
          url: buildSamsungOAuthStartUrl({ state: stateToken }),
        });
        return;
      }
      if (reqPath === ADMIN_CERTS_OAUTH_ISSUE_PATH && clientReq.method === "POST") {
        handleAdminCertsOAuthIssue(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "Certificate issuance failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_CERTS_IMPORT_PATH && clientReq.method === "POST") {
        handleAdminCertsImport(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "Certificate import failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_WGT_CHECK_UPDATE_PATH && clientReq.method === "POST") {
        handleAdminWgtCheckUpdate(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "WGT update check failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_WGT_APPLY_UPDATE_PATH && clientReq.method === "POST") {
        handleAdminWgtApplyUpdate(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "WGT update apply failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_DEPLOY_PATH && clientReq.method === "POST") {
        handleAdminDeploy(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "TV deployment failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_WEBOS_SCAN_PATH && clientReq.method === "POST") {
        handleAdminWebOsScan(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "LG webOS LAN scan failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_WEBOS_PROBE_PATH && clientReq.method === "POST") {
        handleAdminWebOsProbe(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "LG webOS TV probe failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_WEBOS_PAIR_PATH && clientReq.method === "POST") {
        handleAdminWebOsPair(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "LG webOS Auto-Pair failed." });
          }
        });
        return;
      }
      if (reqPath === ADMIN_WEBOS_DEPLOY_PATH && clientReq.method === "POST") {
        handleAdminWebOsDeploy(clientReq, clientRes).catch(() => {
          if (!clientRes.headersSent) {
            sendAdminJson(clientRes, 500, { ok: false, error: "LG webOS deployment failed." });
          }
        });
        return;
      }

      sendAdminJson(clientRes, 404, { ok: false, error: "Admin endpoint not found." });
      return;
    }

    // Unauthenticated LAN discovery & split Bridge-vs-Vibepollo watchdog ping endpoint.
    if (reqPath === BRIDGE_PING_PATH && clientReq.method === "GET") {
      probeUpstreamVibepollo()
        .then((vibepolloHealth) => {
          /** @type {import("@cynthia/core").BridgePingResponse} */
          const payload = {
            bridge: "ok",
            vibepollo: vibepolloHealth,
            hostname: hostName,
            port: listenPort,
          };
          sendJson(clientRes, 200, payload);
        })
        .catch((err) => {
          /** @type {import("@cynthia/core").BridgePingResponse} */
          const payload = {
            bridge: "ok",
            vibepollo: {
              reachable: false,
              port: upstreamPort,
              reason: formatUpstreamError(err),
            },
            hostname: hostName,
            port: listenPort,
          };
          sendJson(clientRes, 200, payload);
        });
      return;
    }

    // Legacy health endpoint retained for manual curl/browser verification.
    if (reqPath === "/bridge-health" && clientReq.method === "GET") {
      sendJson(clientRes, 200, {
        ok: true,
        vibepollo: true,
        hostname: hostName,
        port: listenPort,
        service: "cynthia-vibepollo-lan-bridge",
        upstream: `${upstreamUrl.protocol}//${upstreamUrl.hostname}:${upstreamPort}`,
        pairingSupported: true,
      });
      return;
    }

    // RFC 8628 Local QR-Code + 4-Digit PIN Pairing Endpoints
    if (reqPath === PAIR_START_PATH && clientReq.method === "POST") {
      handlePairStart(clientReq, clientRes).catch(() => {
        if (!clientRes.headersSent) {
          sendJson(clientRes, 500, { ok: false, error: "Internal pairing error" });
        }
      });
      return;
    }
    if (reqPath === PAIR_POLL_PATH && clientReq.method === "POST") {
      handlePairPoll(clientReq, clientRes).catch(() => {
        if (!clientRes.headersSent) {
          sendJson(clientRes, 500, { status: "expired" });
        }
      });
      return;
    }
    if (reqPath === PAIR_APPROVE_PATH && clientReq.method === "POST") {
      handlePairApprove(clientReq, clientRes).catch(() => {
        if (!clientRes.headersSent) {
          sendJson(clientRes, 500, { ok: false, error: "Internal approval error", errorCode: "AUTH_FAILED" });
        }
      });
      return;
    }

    // Self-contained Cynthia brand favicon & local self-hosted font routes
    if (
      (reqPath === "/favicon.svg" || reqPath === "/favicon.ico") &&
      (clientReq.method === "GET" || clientReq.method === "HEAD")
    ) {
      if (reqPath === "/favicon.svg") {
        const svg =
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32" fill="none">' +
          '<defs><linearGradient id="cynthia-fav-grad" x1="4" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">' +
          '<stop offset="0%" stop-color="#EEF1FA" /><stop offset="45%" stop-color="#A9B8FF" /><stop offset="100%" stop-color="#7C6AE6" />' +
          "</linearGradient></defs>" +
          '<rect width="32" height="32" rx="8" fill="#0D1021" />' +
          '<path d="M25.5 9.2A12.2 12.2 0 1 1 9.4 5.6" stroke="#7C6AE6" stroke-width="1.5" stroke-linecap="round" opacity="0.65" />' +
          '<path d="M20.8 25.4A10.2 10.2 0 1 1 20.8 6.6A8.1 8.1 0 1 0 20.8 25.4Z" fill="url(#cynthia-fav-grad)" />' +
          '<path d="M15.2 11.7C15.2 11.0 16.0 10.6 16.6 11.0L23.4 15.3C24.0 15.6 24.0 16.4 23.4 16.7L16.6 21.0C16.0 21.4 15.2 21.0 15.2 20.3V11.7Z" fill="#EEF1FA" />' +
          "</svg>";
        const buf = Buffer.from(svg, "utf8");
        clientRes.writeHead(200, {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Content-Length": String(buf.length),
          "Cache-Control": "public, max-age=86400",
          "X-Content-Type-Options": "nosniff",
        });
        clientRes.end(clientReq.method === "HEAD" ? undefined : buf);
        return;
      }

      const icoCandidates = [
        path.join(runtimeDir, "assets", "favicon.ico"),
        path.join(runtimeDir, "play", "favicon.ico"),
        path.resolve(runtimeDir, "..", "web", "public", "favicon.ico"),
        path.resolve(runtimeDir, "..", "web", "dist", "favicon.ico"),
      ];
      const icoPath = icoCandidates.find((p) => {
        try {
          return fs.existsSync(p) && fs.statSync(p).isFile();
        } catch (_err) {
          return false;
        }
      });
      if (icoPath) {
        const icoBuf = fs.readFileSync(icoPath);
        clientRes.writeHead(200, {
          "Content-Type": "image/x-icon",
          "Content-Length": String(icoBuf.length),
          "Cache-Control": "public, max-age=86400",
          "X-Content-Type-Options": "nosniff",
        });
        clientRes.end(clientReq.method === "HEAD" ? undefined : icoBuf);
        return;
      }
      clientRes.writeHead(204);
      clientRes.end();
      return;
    }

    if (
      reqPath.startsWith("/vibepollo-bridge/assets/fonts/") &&
      (clientReq.method === "GET" || clientReq.method === "HEAD")
    ) {
      const fontName = reqPath.slice("/vibepollo-bridge/assets/fonts/".length);
      const allowedFonts = new Set([
        "outfit-600.woff2",
        "outfit-700.woff2",
        "dm-sans-400.woff2",
        "dm-sans-500.woff2",
        "dm-sans-600.woff2",
        "space-grotesk-500.woff2",
        "space-grotesk-700.woff2",
      ]);
      if (allowedFonts.has(fontName)) {
        const fontCandidates = [
          path.join(runtimeDir, "assets", "fonts", fontName),
          path.resolve(runtimeDir, "..", "..", "packages", "client-ui", "src", "cynthia-ui", "fonts", fontName),
        ];
        const fontPath = fontCandidates.find((p) => {
          try {
            return fs.existsSync(p) && fs.statSync(p).isFile();
          } catch (_err) {
            return false;
          }
        });
        if (fontPath) {
          const fontBuf = fs.readFileSync(fontPath);
          clientRes.writeHead(200, {
            "Content-Type": "font/woff2",
            "Content-Length": String(fontBuf.length),
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
          });
          clientRes.end(clientReq.method === "HEAD" ? undefined : fontBuf);
          return;
        }
      }
      clientRes.writeHead(404);
      clientRes.end();
      return;
    }

    // Self-contained dark-mode mobile approval page (`GET /pair?pin=XXXX`)
    if (reqPath === PAIR_PAGE_PATH && clientReq.method === "GET") {
      const html = renderMobilePairPage({
        hostName,
        prefillPin: reqUrl.searchParams.get("pin") || "",
        hasSavedHostToken: Boolean(loadSavedHostToken(tokenFilePath)),
      });
      clientRes.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none';",
      });
      clientRes.end(html);
      return;
    }

    // Optional standalone Cynthia Web client static route (`GET /play` & `/play/*`)
    // Strictly inherits the Bridge RFC1918 / Tailscale / loopback IP allowlist above.
    const rawPlayPath = String(clientReq.url || "/").split("?")[0];
    if (
      (rawPlayPath === WEB_PLAY_PATH || rawPlayPath.startsWith(`${WEB_PLAY_PATH}/`)) &&
      (clientReq.method === "GET" || clientReq.method === "HEAD")
    ) {
      if (rawPlayPath === WEB_PLAY_PATH) {
        clientRes.writeHead(302, {
          Location: `${WEB_PLAY_PATH}/`,
          "Cache-Control": "no-store",
        });
        clientRes.end();
        return;
      }

      const webCandidates = [
        ...(typeof opts.webClientDir === "string" && opts.webClientDir.trim()
          ? [path.resolve(opts.webClientDir.trim())]
          : []),
        ...(typeof process.env.CYNTHIA_WEB_DIR === "string" && process.env.CYNTHIA_WEB_DIR.trim()
          ? [path.resolve(process.env.CYNTHIA_WEB_DIR.trim())]
          : []),
        path.join(runtimeDir, "play"),
        path.resolve(runtimeDir, "..", "web", "dist"),
      ];
      const webRoot = webCandidates.find((dir) => {
        try {
          return fs.existsSync(path.join(dir, "index.html"));
        } catch (_err) {
          return false;
        }
      });

      if (!webRoot) {
        sendJson(clientRes, 404, {
          ok: false,
          error: "Cynthia Web client bundle not found. Run `pnpm build:web` to build @cynthia/web.",
        });
        return;
      }

      let rawSubpath = rawPlayPath.slice(WEB_PLAY_PATH.length + 1);
      try {
        rawSubpath = decodeURIComponent(rawSubpath);
      } catch (_err) {
        sendJson(clientRes, 400, { ok: false, error: "Malformed URL path." });
        return;
      }
      if (rawSubpath.includes("\0") || rawSubpath.includes("\\")) {
        sendJson(clientRes, 403, { ok: false, error: "Forbidden path." });
        return;
      }

      const relTarget = rawSubpath.replace(/^\/+/, "") || "index.html";
      const resolvedRoot = path.resolve(webRoot);
      const resolvedFile = path.resolve(resolvedRoot, relTarget);
      if (
        resolvedFile !== resolvedRoot &&
        !resolvedFile.startsWith(resolvedRoot + path.sep)
      ) {
        sendJson(clientRes, 403, { ok: false, error: "Forbidden path traversal." });
        return;
      }

      let targetFile = resolvedFile;
      try {
        if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
          sendJson(clientRes, 404, { ok: false, error: "Asset not found." });
          return;
        }
      } catch (_err) {
        sendJson(clientRes, 404, { ok: false, error: "Asset not found." });
        return;
      }

      const ext = path.extname(targetFile).toLowerCase();
      /** @type {Record<string, string>} */
      const mimeTypes = {
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
        ".woff2": "font/woff2",
        ".woff": "font/woff",
        ".json": "application/json; charset=utf-8",
        ".webmanifest": "application/manifest+json; charset=utf-8",
      };
      const contentType = mimeTypes[ext] || "application/octet-stream";
      const cacheControl =
        ext === ".html" ? "no-cache, no-store" : "public, max-age=3600";

      const fileData = fs.readFileSync(targetFile);
      clientRes.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": String(fileData.length),
        "Cache-Control": cacheControl,
        "X-Content-Type-Options": "nosniff",
      });
      if (clientReq.method === "HEAD") {
        clientRes.end();
      } else {
        clientRes.end(fileData);
      }
      return;
    }

    // Standard HTTP-to-HTTPS reverse proxy to local Vibepollo
    const forwardedHeaders = { ...clientReq.headers };
    forwardedHeaders.host = `${upstreamUrl.hostname}:${upstreamPort}`;
    // Strip browser Origin/Referer so Vibepollo's CSRF origin allowlist does not
    // block LAN/file:// requests; X-CSRF-Token & Authorization are still forwarded.
    delete forwardedHeaders.origin;
    delete forwardedHeaders.referer;

    const targetPath = `${upstreamBasePath}${clientReq.url || "/"}`;

    const proxyReq = upstreamClient.request(
      {
        hostname: upstreamUrl.hostname,
        port: upstreamPort,
        path: targetPath,
        method: clientReq.method,
        headers: forwardedHeaders,
        agent: upstreamAgent,
        ...(isUpstreamHttps ? { rejectUnauthorized: !isTrustedPrivateUpstream } : {}),
      },
      (proxyRes) => {
        const responseHeaders = { ...proxyRes.headers };
        for (const key of Object.keys(responseHeaders)) {
          if (key.toLowerCase().startsWith("access-control-")) {
            delete responseHeaders[key];
          }
        }
        Object.assign(responseHeaders, cors);

        clientRes.writeHead(proxyRes.statusCode || 502, responseHeaders);
        proxyRes.pipe(clientRes);
      }
    );

    proxyReq.on("error", (/** @type {NodeJS.ErrnoException} */ err) => {
      const message = `Upstream Vibepollo unreachable (${err.code || err.message})`;
      console.error(`[bridge] ${clientReq.method} ${reqPath} -> ${message}`);
      if (!clientRes.headersSent) {
        sendJson(clientRes, 502, { status: false, error: message });
      } else {
        clientRes.end();
      }
    });

    clientReq.on("aborted", () => {
      proxyReq.destroy();
    });

    clientReq.pipe(proxyReq);
  });

  // Forward WebSocket upgrade tunnels cleanly to upstream Vibepollo (strict IP allowlist enforced).
  server.on("upgrade", (req, clientSocket, head) => {
    const remoteIp = (req.socket && req.socket.remoteAddress) || "";
    if (!isAllowedBridgeClientIp(remoteIp)) {
      try {
        clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        clientSocket.destroy();
      } catch (_err) { }
      return;
    }

    const targetPath = `${upstreamBasePath}${req.url || "/"}`;
    const upstreamSocket = isUpstreamHttps
      ? tls.connect({
        host: upstreamUrl.hostname,
        port: upstreamPort,
        rejectUnauthorized: !isTrustedPrivateUpstream,
      })
      : net.connect({
        host: upstreamUrl.hostname,
        port: upstreamPort,
      });

    const onError = () => {
      try { clientSocket.destroy(); } catch (_err) { }
      try { upstreamSocket.destroy(); } catch (_err) { }
    };

    upstreamSocket.on("error", onError);
    clientSocket.on("error", onError);

    const eventName = isUpstreamHttps ? "secureConnect" : "connect";
    upstreamSocket.once(eventName, () => {
      const lines = [`${req.method || "GET"} ${targetPath} HTTP/${req.httpVersion || "1.1"}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const name = req.rawHeaders[i];
        const value = req.rawHeaders[i + 1];
        const lower = name.toLowerCase();
        if (lower === "host") {
          lines.push(`Host: ${upstreamUrl.hostname}:${upstreamPort}`);
        } else if (lower === "origin" || lower === "referer") {
          continue;
        } else {
          lines.push(`${name}: ${value}`);
        }
      }
      lines.push("", "");
      upstreamSocket.write(lines.join("\r\n"));
      if (head && head.length > 0) {
        upstreamSocket.write(head);
      }
      upstreamSocket.pipe(clientSocket);
      clientSocket.pipe(upstreamSocket);
    });
  });

  server.on("close", () => {
    clearInterval(sweepTimer);
    pairingStore.clear();
    upstreamAgent.destroy();
  });

  return {
    server,
    pairingStore,
    certStore,
    adminCsrfToken,
    listenHost,
    listenPort,
    upstreamUrl,
    upstreamPort,
    upstreamBasePath,
    hostName,
  };
}

// ---------------------------------------------------------------------------
// Direct CLI Entrypoint (supports ESM .mjs, bundled CJS .cjs, and pkg/SEA .exe)
// ---------------------------------------------------------------------------

function isDirectCliEntrypoint() {
  if (isPackagedExecutable()) {
    return true;
  }
  if (typeof require !== "undefined" && typeof module !== "undefined") {
    return require.main === module;
  }
  try {
    if (
      typeof import.meta !== "undefined" &&
      import.meta.url &&
      typeof process.argv[1] === "string"
    ) {
      return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
    }
  } catch (_err) {}
  return false;
}

if (isDirectCliEntrypoint()) {
  let instance;
  try {
    instance = createBridgeServer();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[bridge] Startup configuration error:`, msg);
    process.exit(1);
  }

  const { server, listenHost, listenPort, upstreamUrl, upstreamPort, upstreamBasePath, hostName } = instance;

  server.on("error", (/** @type {NodeJS.ErrnoException} */ err) => {
    console.error(`[bridge] Failed to listen on ${listenHost}:${listenPort}:`, err.message);
    process.exit(1);
  });

  server.listen(listenPort, listenHost, () => {
    console.log("Cynthia Vibepollo LAN Bridge running");
    console.log(`  Hostname : ${hostName}`);
    console.log(`  Upstream : ${upstreamUrl.protocol}//${upstreamUrl.hostname}:${upstreamPort}${upstreamBasePath}`);
    console.log(`  Listening: http://${listenHost}:${listenPort}`);
    const addrs = listLanIpv4s();
    if (addrs.length > 0) {
      console.log("  Samsung TV LAN URLs (or click 'Scan LAN' in Add Host):");
      for (const { name, address } of addrs) {
        console.log(`    http://${address}:${listenPort}  (${name})`);
      }
    }
    console.log(`  Admin UI : http://127.0.0.1:${listenPort}${ADMIN_DASHBOARD_PATH}`);
    console.log(`  Ping     : http://127.0.0.1:${listenPort}${BRIDGE_PING_PATH}`);
    console.log(`  Pair Page: http://127.0.0.1:${listenPort}${PAIR_PAGE_PATH}`);
  });

  /** @param {string} signal */
  function shutdown(signal) {
    console.log(`\n[bridge] Received ${signal}, shutting down...`);
    server.close(() => {
      process.exit(0);
    });
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}