#!/usr/bin/env node
/**
 * VoidLink-Tizen LAN HTTP-to-HTTPS Bridge for Samsung Tizen TVs
 *
 * Zero-dependency Node.js reverse proxy for an unmodified Windows Vibepollo PC.
 * Samsung Tizen 6.5 (Chrome 85) .wgt apps reject Vibepollo's self-signed TLS cert
 * on https://<lan-ip>:47990 and cannot resolve Tailscale 100.x.y.z / *.ts.net hosts.
 *
 * Run this on your Windows Vibepollo host:
 *   node scripts/vibepollo-lan-bridge.mjs
 *
 * Optional environment variables:
 *   BRIDGE_HOST=0.0.0.0                     Listen interface (default: 0.0.0.0)
 *   BRIDGE_PORT=47991                       Listen HTTP port (default: 47991)
 *   VIBEPOLLO_TARGET=https://127.0.0.1:47990 Upstream Vibepollo URL
 *   BRIDGE_ALLOW_ORIGIN=*                   CORS Access-Control-Allow-Origin override
 *
 * Security note:
 *   This bridge terminates TLS locally for your home LAN only. Ensure Windows
 *   Firewall restricts TCP 47991 to your Private/LAN subnet. All /api/* endpoints
 *   remain protected by Vibepollo's Bearer API Token authentication.
 */

import http from "node:http";
import https from "node:https";
import os from "node:os";

const LISTEN_HOST = process.env.BRIDGE_HOST || "0.0.0.0";
const LISTEN_PORT = Number(process.env.BRIDGE_PORT || 47991);
const UPSTREAM_RAW = process.env.VIBEPOLLO_TARGET || "https://127.0.0.1:47990";
const ALLOW_ORIGIN_OVERRIDE = process.env.BRIDGE_ALLOW_ORIGIN || "";

let upstreamUrl;
try {
  upstreamUrl = new URL(UPSTREAM_RAW);
} catch (err) {
  console.error(`[bridge] Invalid VIBEPOLLO_TARGET "${UPSTREAM_RAW}":`, err.message);
  process.exit(1);
}

const isUpstreamHttps = upstreamUrl.protocol === "https:";
const upstreamClient = isUpstreamHttps ? https : http;
const upstreamPort = Number(upstreamUrl.port) || (isUpstreamHttps ? 443 : 80);
const upstreamBasePath = upstreamUrl.pathname.replace(/\/+$/, "");

// Reuse sockets to localhost Vibepollo and accept its self-signed certificate.
const upstreamAgent = isUpstreamHttps
  ? new https.Agent({ keepAlive: true, rejectUnauthorized: false })
  : new http.Agent({ keepAlive: true });

function corsHeadersFor(req) {
  const reqOrigin = req.headers.origin;
  let allowOrigin = ALLOW_ORIGIN_OVERRIDE || "*";
  if (!ALLOW_ORIGIN_OVERRIDE && reqOrigin && reqOrigin !== "null") {
    allowOrigin = reqOrigin;
  }
  const headers = {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-CSRF-Token, Accept",
    "Access-Control-Expose-Headers": "Content-Type, Content-Length, Cache-Control",
    "Access-Control-Max-Age": "600",
  };
  if (allowOrigin !== "*") {
    headers["Vary"] = "Origin";
  }
  return headers;
}

function listLanIpv4s() {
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
  const cors = corsHeadersFor(clientReq);

  // Handle browser CORS preflight immediately without hitting Vibepollo.
  if (clientReq.method === "OPTIONS") {
    clientRes.writeHead(204, cors);
    clientRes.end();
    return;
  }

  // Lightweight unauthenticated health check for quick LAN verification.
  if (clientReq.url === "/bridge-health" && clientReq.method === "GET") {
    const body = JSON.stringify({
      ok: true,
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
  // block LAN/file:// requests; X-CSRF-Token is still forwarded if present.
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
      // Replace Vibepollo's hardcoded https://localhost:47990 CORS headers.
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

  proxyReq.on("error", (err) => {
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

server.on("error", (err) => {
  console.error(`[bridge] Failed to listen on ${LISTEN_HOST}:${LISTEN_PORT}:`, err.message);
  process.exit(1);
});

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log("VoidLink-Tizen Vibepollo LAN Bridge running");
  console.log(`  Upstream : ${upstreamUrl.protocol}//${upstreamUrl.hostname}:${upstreamPort}${upstreamBasePath}`);
  console.log(`  Listening: http://${LISTEN_HOST}:${LISTEN_PORT}`);
  const addrs = listLanIpv4s();
  if (addrs.length > 0) {
    console.log("  Enter one of these URLs in VoidLink-Tizen on your Samsung TV:");
    for (const { name, address } of addrs) {
      console.log(`    http://${address}:${LISTEN_PORT}  (${name})`);
    }
  }
  console.log(`  Health   : http://127.0.0.1:${LISTEN_PORT}/bridge-health`);
});

function shutdown(signal) {
  console.log(`\n[bridge] Received ${signal}, shutting down...`);
  server.close(() => {
    upstreamAgent.destroy();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
