import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

async function importVibepolloNativeTransport() {
  const srcPath = path.join(appDir, "src/transport/vibepollo-native.js");
  const coreDistUrl = pathToFileURL(
    path.resolve(appDir, "../../packages/core/dist/index.js")
  ).href;
  const webrtcUrl = pathToFileURL(path.join(appDir, "src/webrtc/index.js")).href;
  const inputUrl = pathToFileURL(path.join(appDir, "src/input/index.js")).href;
  const coverUrl = pathToFileURL(path.join(appDir, "src/transport/cover-cache.js")).href;

  // Rewrite relative & workspace imports so Node ESM can execute directly without Vite
  const raw = fs.readFileSync(srcPath, "utf8");
  const rewritten = raw
    .replace(/from\s+["']@voidlink\/core["']/g, `from ${JSON.stringify(coreDistUrl)}`)
    .replace(/from\s+["']\.\.\/webrtc\/index\.js["']/g, `from ${JSON.stringify(webrtcUrl)}`)
    .replace(/from\s+["']\.\.\/input\/index\.js["']/g, `from ${JSON.stringify(inputUrl)}`)
    .replace(/from\s+["']\.\/cover-cache\.js["']/g, `from ${JSON.stringify(coverUrl)}`);

  // Also ensure src/webrtc/capabilities.js resolves @voidlink/core if needed:
  // Instead of relying on node resolving @voidlink/core inside webrtc/capabilities.js,
  // stub minimal browser-independent webrtc/input/cover modules via inline data URLs.
  const stubWebrtc =
    "data:text/javascript;base64," +
    Buffer.from(
      `export function applyVideoBitrateFloor(s){return s;}
       export function createPeerConnectionInstance(){throw new Error("PC_NOT_USED");}
       export function createStatsMonitor(){return {start(){},stop(){}};}
       export function declinePlayoutDelay(s){return s;}
       export function enforceHevcMainTier(s){return s;}
       export function getSupportedWebRtcVideoCodecs(){return globalThis.__TEST_LOCAL_CODECS__ || {h264:true,hevc:true,av1:false};}
       export function hasPlayoutDelayExtension(){return false;}
       export function minimizeReceiverDelay(){}
       export function selectPreferredVideoCodecs(){return [];}
       export function separateAudioSync(s){return s;}`,
      "utf8"
    ).toString("base64");
  const stubInput =
    "data:text/javascript;base64," +
    Buffer.from("export function createGamepadEngine(){return {start(){},stop(){},reannounceAll(){}};}", "utf8").toString("base64");
  const stubCover =
    "data:text/javascript;base64," +
    Buffer.from("export function createCoverCache(){return {fetchAuthenticatedCover: async () => null};}", "utf8").toString("base64");

  const finalSrc = raw
    .replace(/from\s+["']@voidlink\/core["']/g, `from ${JSON.stringify(coreDistUrl)}`)
    .replace(/from\s+["']\.\.\/webrtc\/index\.js["']/g, `from ${JSON.stringify(stubWebrtc)}`)
    .replace(/from\s+["']\.\.\/input\/index\.js["']/g, `from ${JSON.stringify(stubInput)}`)
    .replace(/from\s+["']\.\/cover-cache\.js["']/g, `from ${JSON.stringify(stubCover)}`);

  const dataUrl = "data:text/javascript;base64," + Buffer.from(finalSrc, "utf8").toString("base64");
  return import(dataUrl);
}

function makeJsonResponse(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(data),
    json: async () => data,
  };
}

describe("@voidlink/tizen Vibepollo transport readiness gate, capability caching & watchdog", () => {
  it("caches capabilities in connect() and rejects cleanly when availability.state !== 'ready'", async () => {
    const mod = await importVibepolloNativeTransport();
    const prevFetch = globalThis.fetch;
    try {
      // 1. Ready host caches capabilities and exposes getCapabilities()
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.endsWith("/api/webrtc/capabilities")) {
          return makeJsonResponse(200, {
            availability: { reason: "", state: "ready" },
            codecs: {
              av1: { hdr: false, supported: false },
              h264: { hdr: false, supported: true },
              hevc: { hdr: true, supported: true },
            },
            enabled: true,
            hdr_policy: "automatic",
            hdr_policy_allows: true,
            limits: { max_bitrate_kbps: 500000, max_fps: 1000 },
          });
        }
        if (u.endsWith("/api/apps")) {
          return makeJsonResponse(200, { apps: [{ id: 1, name: "Desktop" }] });
        }
        if (u.endsWith("/api/session/status")) {
          return makeJsonResponse(200, { activeSessions: 0, appRunning: false });
        }
        return makeJsonResponse(404, { error: "Not found" });
      };

      const transport = mod.createVibepolloNativeTransport({
        id: "host-1",
        name: "Gaming PC",
        baseUrl: "http://10.0.0.40:47991",
        apiToken: "tok_test",
      });
      assert.equal(transport.getCapabilities(), null);
      const connected = await transport.connect();
      assert.ok(connected.capabilities);
      assert.equal(transport.getCapabilities().codecs.av1.supported, false);
      assert.equal(transport.getCapabilities().codecs.hevc.supported, true);

      // 2. Host with availability.state !== "ready" surfaces availability.reason
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.endsWith("/api/webrtc/capabilities")) {
          return makeJsonResponse(200, {
            availability: { reason: "Capture backend warming up", state: "initializing" },
            enabled: true,
          });
        }
        if (u.endsWith("/api/apps")) {
          return makeJsonResponse(200, { apps: [] });
        }
        return makeJsonResponse(200, { activeSessions: 0 });
      };

      const notReadyTransport = mod.createVibepolloNativeTransport({
        id: "host-2",
        name: "Gaming PC",
        baseUrl: "http://10.0.0.40:47991",
        apiToken: "tok_test",
      });
      await assert.rejects(
        () => notReadyTransport.connect(),
        (err) => {
          assert.equal(err.message, "Capture backend warming up");
          assert.equal(err.isHostNotReady, true);
          return true;
        }
      );

      // Pre-flight startSession() also enforces readiness gate before session POST
      await assert.rejects(
        () =>
          notReadyTransport.startSession(
            { id: "1", title: "Desktop" },
            { width: 1920, height: 1080, fps: 60, codec: "h264", bitrateKbps: 30000 }
          ),
        /Capture backend warming up/
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("queries /vibepollo-bridge/ping on 502 from :47991 bridge and surfaces split watchdog error", async () => {
    const mod = await importVibepolloNativeTransport();
    const prevFetch = globalThis.fetch;
    let pingCalls = 0;

    try {
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.endsWith("/vibepollo-bridge/ping")) {
          pingCalls += 1;
          return makeJsonResponse(200, {
            bridge: "ok",
            vibepollo: { reachable: false, port: 47990, reason: "ECONNREFUSED" },
            hostname: "GAMING-PC",
            port: 47991,
          });
        }
        return makeJsonResponse(502, { error: "Bad Gateway" });
      };

      const transport = mod.createVibepolloNativeTransport({
        id: "host-bridge",
        name: "Gaming PC",
        baseUrl: "http://10.0.0.40:47991",
        apiToken: "tok_test",
      });

      await assert.rejects(
        () => transport.connect(),
        (err) => {
          assert.equal(err.isVibepolloDown, true);
          assert.equal(err.bridgeOnline, true);
          assert.equal(err.vibepolloPort, 47990);
          assert.match(
            err.message,
            /Gaming PC is awake \(VoidLink Bridge online\), waiting for Vibepollo \(:47990\) service/i
          );
          return true;
        }
      );
      assert.ok(pingCalls >= 1, "Expected /vibepollo-bridge/ping watchdog probe");
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("renders neutral muted > 60 Mbps helper copy in index.html & styles.css without warning yellow", () => {
    const expectedCopy =
      "Bitrates above 60 Mbps require strong Wi-Fi or Gigabit Ethernet; lower bitrate if you notice stutter.";
    const html = fs.readFileSync(path.join(appDir, "index.html"), "utf8");
    const css = fs.readFileSync(path.join(appDir, "src/voidlink-ui/styles.css"), "utf8");

    assert.ok(html.includes(expectedCopy), "index.html must contain the updated neutral > 60 Mbps helper copy");
    assert.equal(html.includes("USB Gigabit Ethernet adapter"), false, "Hardware-specific USB adapter copy must be removed");
    assert.match(
      css,
      /\.setting-inline-hint\s*\{[^}]*color:\s*var\(--text-secondary\)/,
      ".setting-inline-hint must use muted secondary helper color"
    );
    assert.equal(css.includes("#f3c46b"), false, "Loud warning yellow must not style .setting-inline-hint");
  });
});
