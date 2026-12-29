#!/usr/bin/env node
/**
 * VoidLink-Tizen — Zero-Dependency LAN HTTP-to-HTTPS Bridge for Samsung Tizen TVs
 *
 * Uses ONLY built-in Node.js modules (`node:http`, `node:https`, `node:os`, `node:net`, `node:tls`).
 * Listens on http://0.0.0.0:47991 and proxies all REST (GET/POST/PUT/PATCH/DELETE) and
 * WebSocket upgrade requests to local Vibepollo at https://127.0.0.1:47990
 * (accepting the local loopback self-signed certificate only).
 *
 * Also exposes:
 *   GET /vibepollo-bridge/ping -> { "vibepollo": true, "hostname": "<host>", "port": 47991 }
 * for zero-typing "Scan LAN" host discovery on Samsung Tizen TVs.
 *
 * Usage:
 *   node apps/lan-bridge/vibepollo-lan-bridge.mjs
 *   (or copy apps/lan-bridge/dist/ to Windows and run `node vibepollo-lan-bridge.mjs`)
 *
 * Optional environment variables:
 *   BRIDGE_HOST=0.0.0.0                     Listen interface (default: 0.0.0.0)
 *   BRIDGE_PORT=47991                       Listen HTTP port (default: 47991)
 *   VIBEPOLLO_TARGET=https://127.0.0.1:47990 Upstream Vibepollo URL
 *   BRIDGE_ALLOW_ORIGIN=*                   CORS Access-Control-Allow-Origin (default: *)
 */

import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import tls from "node:tls";

const LISTEN_HOST = process.env.BRIDGE_HOST || "0.0.0.0";
const LISTEN_PORT = Number(process.env.BRIDGE_PORT || 47991);
const UPSTREAM_RAW = process.env.VIBEPOLLO_TARGET || "https://127.0.0.1:47990";
const ALLOW_ORIGIN = process.env.BRIDGE_ALLOW_ORIGIN || "*";

/** @type {URL} */
let upstreamUrl;
try {
  upstreamUrl = new URL(UPSTREAM_RAW);
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[bridge] Invalid VIBEPOLLO_TARGET "${UPSTREAM_RAW}":`, msg);
  process.exit(1);
}

const isUpstreamHttps = upstreamUrl.protocol === "https:";
const upstreamClient = isUpstreamHttps ? https : http;
const upstreamPort = Number(upstreamUrl.port) || (isUpstreamHttps ? 443 : 80);
const upstreamBasePath = upstreamUrl.pathname.replace(/\/+$/, "");

// Only relax TLS verification on local loopback (127.0.0.1 / localhost / ::1).
const isLocalLoopback =
  upstreamUrl.hostname === "127.0.0.1" ||
  upstreamUrl.hostname === "localhost" ||
  upstreamUrl.hostname === "::1";

const upstreamAgent = isUpstreamHttps
  ? new https.Agent({ keepAlive: true, rejectUnauthorized: !isLocalLoopback })
  : new http.Agent({ keepAlive: true });

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": ALLOW_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, X-CSRF-Token",
    "Access-Control-Expose-Headers": "Content-Type, Content-Length, Cache-Control",
    "Access-Control-Max-Age": "600",
  };
}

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

const server = http.createServer((clientReq, clientRes) => {
  const cors = corsHeaders();

  // Handle CORS preflight immediately without forwarding to Vibepollo.
  if (clientReq.method === "OPTIONS") {
    clientRes.writeHead(204, cors);
    clientRes.end();
    return;
  }

  const reqPath = (clientReq.url || "/").split("?")[0];

  // Unauthenticated LAN discovery ping endpoint for Samsung TV "Scan LAN".
  if (reqPath === "/vibepollo-bridge/ping" && clientReq.method === "GET") {
    /** @type {import("@voidlink/core").BridgePingResponse} */
    const payload = {
      vibepollo: true,
      hostname: os.hostname(),
      port: LISTEN_PORT,
    };
    const body = JSON.stringify(payload);
    clientRes.writeHead(200, {
      ...cors,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    clientRes.end(body);
    return;
  }

  // Legacy health endpoint retained for manual curl/browser verification.
  if (reqPath === "/bridge-health" && clientReq.method === "GET") {
    const body = JSON.stringify({
      ok: true,
      vibepollo: true,
      hostname: os.hostname(),
      port: LISTEN_PORT,
      service: "voidlink-tizen-vibepollo-lan-bridge",
      upstream: `${upstreamUrl.protocol}//${upstreamUrl.hostname}:${upstreamPort}`,
    });
    clientRes.writeHead(200, {
      ...cors,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    clientRes.end(body);
    return;
  }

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
    console.error(`[bridge] ${clientReq.method} ${clientReq.url} -> ${message}`);
    if (!clientRes.headersSent) {
      clientRes.writeHead(502, {
        ...cors,
        "Content-Type": "application/json; charset=utf-8",
      });
    }
    clientRes.end(JSON.stringify({ status: false, error: message }));
  });

  clientReq.on("aborted", () => {
    proxyReq.destroy();
  });

  clientReq.pipe(proxyReq);
});

// Forward WebSocket upgrade tunnels cleanly to upstream Vibepollo (TLS on loopback).
server.on("upgrade", (req, clientSocket, head) => {
  const targetPath = `${upstreamBasePath}${req.url || "/"}`;
  const upstreamSocket = isUpstreamHttps
    ? tls.connect({
        host: upstreamUrl.hostname,
        port: upstreamPort,
        rejectUnauthorized: !isLocalLoopback,
      })
    : net.connect({
        host: upstreamUrl.hostname,
        port: upstreamPort,
      });

  const onError = () => {
    try { clientSocket.destroy(); } catch (_err) {}
    try { upstreamSocket.destroy(); } catch (_err) {}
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

server.on("error", (err) => {
  console.error(`[bridge] Failed to listen on ${LISTEN_HOST}:${LISTEN_PORT}:`, err.message);
  process.exit(1);
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log("VoidLink-Tizen Vibepollo LAN Bridge running");
  console.log(`  Hostname : ${os.hostname()}`);
  console.log(`  Upstream : ${upstreamUrl.protocol}//${upstreamUrl.hostname}:${upstreamPort}${upstreamBasePath}`);
  console.log(`  Listening: http://${LISTEN_HOST}:${LISTEN_PORT}`);
  const addrs = listLanIpv4s();
  if (addrs.length > 0) {
    console.log("  Samsung TV LAN URLs (or click 'Scan LAN' in Add Host):");
    for (const { name, address } of addrs) {
      console.log(`    http://${address}:${LISTEN_PORT}  (${name})`);
    }
  }
  console.log(`  Ping     : http://127.0.0.1:${LISTEN_PORT}/vibepollo-bridge/ping`);
});

/** @param {string} signal */
function shutdown(signal) {
  console.log(`\n[bridge] Received ${signal}, shutting down...`);
  server.close(() => {
    upstreamAgent.destroy();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
