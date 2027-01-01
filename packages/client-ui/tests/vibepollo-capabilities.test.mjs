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

describe("@voidlink/client-ui Vibepollo transport readiness gate, capability caching & watchdog", () => {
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

  it("enforces H.264 default/fallback and <=1080p 120fps cap on Tizen WebView", async () => {
    const mod = await importVibepolloNativeTransport();
    const prevFetch = globalThis.fetch;
    const prevLocalCodecs = globalThis.__TEST_LOCAL_CODECS__;
    let capturedCreateBody = null;

    try {
      globalThis.__TEST_LOCAL_CODECS__ = { h264: true, hevc: true, av1: false };
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.endsWith("/api/csrf-token")) {
          return makeJsonResponse(200, { csrf_token: "csrf_test" });
        }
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
        if (u.endsWith("/api/webrtc/sessions") && init && init.method === "POST") {
          capturedCreateBody = JSON.parse(init.body);
          return makeJsonResponse(200, { session: { id: "" }, ice_servers: [] });
        }
        return makeJsonResponse(200, {});
      };

      const transport = mod.createVibepolloNativeTransport(
        {
          id: "host-tizen",
          name: "Gaming PC",
          baseUrl: "http://10.0.0.40:47991",
          apiToken: "tok_test",
        },
        { isTizenWebView: true }
      );
      const connected = await transport.connect();
      const mode1080 = connected.capabilities.videoModes.find((m) => m.width === 1920);
      const mode1440 = connected.capabilities.videoModes.find((m) => m.width === 2560);
      const mode4k = connected.capabilities.videoModes.find((m) => m.width === 3840);
      assert.equal(mode1080.defaultCodec, "h264");
      assert.equal(mode1440.defaultCodec, "h264");
      assert.equal(mode4k.defaultCodec, "h264");
      assert.deepEqual(mode1080.frameRates, [30, 60, 90, 120]);
      assert.deepEqual(mode1440.frameRates, [30, 60]);
      assert.deepEqual(mode4k.frameRates, [30, 60]);

      // Requesting HEVC + 1440p @ 120 FPS on Tizen must send H.264 + 60 FPS
      await assert.rejects(
        () =>
          transport.startSession(
            { id: "1", title: "Desktop" },
            { width: 2560, height: 1440, fps: 120, codec: "hevc", hdr: true, bitrateKbps: 60000 }
          ),
        /did not return a WebRTC session ID/i
      );
      assert.ok(capturedCreateBody, "Expected POST /api/webrtc/sessions payload");
      assert.equal(capturedCreateBody.codec, "h264");
      assert.equal(capturedCreateBody.hdr, false);
      assert.equal(capturedCreateBody.fps, 60);
      assert.equal(capturedCreateBody.width, 2560);
      assert.equal(capturedCreateBody.height, 1440);
    } finally {
      globalThis.fetch = prevFetch;
      globalThis.__TEST_LOCAL_CODECS__ = prevLocalCodecs;
    }
  });
});
