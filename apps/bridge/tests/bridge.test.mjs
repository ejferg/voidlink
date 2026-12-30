import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  BRIDGE_PING_PATH,
  PAIR_APPROVE_PATH,
  PAIR_PAGE_PATH,
  PAIR_POLL_PATH,
  PAIR_START_PATH,
  createBridgeServer,
  formatUpstreamError,
  isAllowedBridgeClientIp,
  isPackagedExecutable,
  isTrustedPrivateUpstreamHost,
  renderMobilePairPage,
  resolveRuntimeDir,
} from "../vibepollo-lan-bridge.mjs";

function invokeHttp(server, { method, url, body, remoteAddress = "::ffff:10.0.0.50", headers = {} }) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.headers = { host: "10.0.0.40:47991", ...headers };
    req.socket = { remoteAddress };

    const resChunks = [];
    const res = new EventEmitter();
    res.headersSent = false;
    res.statusCode = 200;
    res.headers = {};
    res.writeHead = (code, hdrs) => {
      res.statusCode = code;
      res.headers = hdrs || {};
      res.headersSent = true;
    };
    res.write = (c) => {
      resChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
    };
    res.end = (c) => {
      if (c !== undefined) res.write(c);
      const text = Buffer.concat(resChunks).toString("utf8");
      let json = null;
      try {
        json = JSON.parse(text);
      } catch (_err) {}
      resolve({ status: res.statusCode, headers: res.headers, text, json });
    };

    server.emit("request", req, res);
    if (body !== undefined) {
      req.end(typeof body === "string" ? body : JSON.stringify(body));
    } else {
      req.end();
    }
  });
}

describe("@voidlink/bridge security & upstream TLS policy", () => {
  it("trusts self-signed TLS only on loopback, RFC1918 private LAN, and Tailscale CGNAT", () => {
    // Trusted private targets
    assert.equal(isTrustedPrivateUpstreamHost("localhost"), true);
    assert.equal(isTrustedPrivateUpstreamHost("127.0.0.1"), true);
    assert.equal(isTrustedPrivateUpstreamHost("::1"), true);
    assert.equal(isTrustedPrivateUpstreamHost("10.0.0.40"), true);
    assert.equal(isTrustedPrivateUpstreamHost("172.16.4.20"), true);
    assert.equal(isTrustedPrivateUpstreamHost("172.31.255.1"), true);
    assert.equal(isTrustedPrivateUpstreamHost("192.168.1.50"), true);
    assert.equal(isTrustedPrivateUpstreamHost("100.105.175.6"), true);
    assert.equal(isTrustedPrivateUpstreamHost("100.64.0.1"), true);

    // Public internet, link-local, and arbitrary DNS hostnames MUST keep strict TLS verification
    assert.equal(isTrustedPrivateUpstreamHost("8.8.8.8"), false);
    assert.equal(isTrustedPrivateUpstreamHost("1.1.1.1"), false);
    assert.equal(isTrustedPrivateUpstreamHost("169.254.10.20"), false);
    assert.equal(isTrustedPrivateUpstreamHost("100.63.255.255"), false);
    assert.equal(isTrustedPrivateUpstreamHost("100.128.0.1"), false);
    assert.equal(isTrustedPrivateUpstreamHost("172.15.0.1"), false);
    assert.equal(isTrustedPrivateUpstreamHost("172.32.0.1"), false);
    assert.equal(isTrustedPrivateUpstreamHost("example.com"), false);
    assert.equal(isTrustedPrivateUpstreamHost(""), false);
  });

  it("formats upstream error codes safely without leaking credentials", () => {
    const errWithCode = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    assert.equal(formatUpstreamError(errWithCode), "ECONNREFUSED");
    assert.equal(formatUpstreamError(new Error("Request timed out")), "Request timed out");
    assert.equal(formatUpstreamError(null), "UNKNOWN");
  });

  it("enforces IP allowlist (403 FORBIDDEN_NETWORK) on public and link-local clients", async () => {
    const bridge = createBridgeServer({
      listenHost: "127.0.0.1",
      listenPort: 47991,
      upstreamTarget: "http://127.0.0.1:47990",
      hostName: "TEST-PC",
    });
    try {
      const pubRes = await invokeHttp(bridge.server, {
        method: "GET",
        url: BRIDGE_PING_PATH,
        remoteAddress: "8.8.8.8",
      });
      assert.equal(pubRes.status, 403);
      assert.equal(pubRes.json.errorCode, "FORBIDDEN_NETWORK");

      const llRes = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_START_PATH,
        remoteAddress: "::ffff:169.254.10.20",
        body: {},
      });
      assert.equal(llRes.status, 403);
      assert.equal(llRes.json.errorCode, "FORBIDDEN_NETWORK");

      // Verify CORS Access-Control-Allow-Origin: * for file:// and Origin: null (packaged Tizen .wgt)
      for (const origin of ["null", "file://"]) {
        const pingRes = await invokeHttp(bridge.server, {
          method: "GET",
          url: BRIDGE_PING_PATH,
          remoteAddress: "::ffff:10.0.0.50",
          headers: { origin },
        });
        assert.equal(pingRes.status, 200);
        assert.equal(pingRes.headers["Access-Control-Allow-Origin"], "*");

        const optRes = await invokeHttp(bridge.server, {
          method: "OPTIONS",
          url: PAIR_START_PATH,
          remoteAddress: "::ffff:10.0.0.50",
          headers: { origin },
        });
        assert.equal(optRes.status, 204);
        assert.equal(optRes.headers["Access-Control-Allow-Origin"], "*");
      }

      assert.equal(isAllowedBridgeClientIp("100.105.175.6"), true);
    } finally {
      bridge.server.close();
    }
  });

  it("renders valid * { box-sizing: border-box; } CSS and sanitizes ?pin on GET /pair", () => {
    const html = renderMobilePairPage({
      hostName: "GAMING-PC",
      prefillPin: "4821",
      hasSavedHostToken: false,
    });
    assert.ok(html.includes("* { box-sizing: border-box;"), "CSS wildcard selector must be intact");
    assert.ok(html.includes('value="4821"'));

    const xssHtml = renderMobilePairPage({
      hostName: "GAMING-PC",
      prefillPin: '<script>alert("x")</script>',
      hasSavedHostToken: false,
    });
    assert.ok(xssHtml.includes('value=""') && !xssHtml.includes('alert("x")'));
  });

  it("resolves runtime directory cleanly in script mode and packaged mode", () => {
    assert.equal(isPackagedExecutable(), false);
    const dir = resolveRuntimeDir();
    assert.ok(typeof dir === "string" && dir.length > 0);
  });

  it("includes production Inno Setup script and self-copy / -KeepFiles PowerShell guards", () => {
    const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const iss = fs.readFileSync(path.join(appDir, "installer/VoidLink-Bridge.iss"), "utf8");
    assert.ok(iss.includes("AppId={{8F6B4E2D-5C9A-4E71-9B18-4D2A7E9C4791}}"));
    assert.ok(iss.includes("ArchitecturesAllowed=x64compatible"));
    assert.ok(iss.includes("ArchitecturesInstallIn64BitMode=x64compatible"));
    assert.ok(iss.includes("OutputBaseFilename=VoidLink-Bridge-Setup-x64"));
    assert.ok(iss.includes("CloseApplications=no"));
    assert.ok(iss.includes('-InstallDir ""{app}""'));
    assert.ok(iss.includes("-KeepFiles"));
    assert.ok(iss.includes("VoidLinkBridgeService.exe"));
    assert.ok(iss.includes("http://127.0.0.1:47991/admin"));
    assert.ok(iss.includes("Open VoidLink Dashboard to install VoidLink on your Samsung TV"));
    assert.ok(iss.includes("postinstall shellexec skipifsilent"));
    assert.ok(iss.includes('Source: "..\\dist\\assets\\VoidLinkTizen.wgt"'));

    const installPs = fs.readFileSync(path.join(appDir, "install-windows-lan-bridge.ps1"), "utf8");
    assert.ok(installPs.includes("Copy-FileIfDistinct"), "Installer must guard against self-copy in {app}");
    assert.ok(installPs.includes("Stop-LingeringBridgeProcesses"), "Installer must release handles on upgrade");
    assert.ok(installPs.includes("[switch]$OpenDashboard"), "Installer must expose optional -OpenDashboard switch");
    assert.ok(installPs.includes("VoidLinkTizen.wgt"), "Installer must copy bundled offline VoidLinkTizen.wgt");
    assert.equal(/[^\x00-\x7F]/.test(installPs), false, "install-windows-lan-bridge.ps1 must stay pure ASCII for Windows PowerShell 5.1");

    const uninstallPs = fs.readFileSync(path.join(appDir, "uninstall-windows-lan-bridge.ps1"), "utf8");
    assert.ok(uninstallPs.includes("[switch]$KeepFiles"), "Uninstaller must expose -KeepFiles for Inno Setup");
    assert.equal(/[^\x00-\x7F]/.test(uninstallPs), false, "uninstall-windows-lan-bridge.ps1 must stay pure ASCII for Windows PowerShell 5.1");
  });
});

describe("@voidlink/bridge RFC 8628 pairing lifecycle & 502 non-lockout", () => {
  it("does NOT burn the user's 5 PIN attempts when upstream Vibepollo returns 502 unreachable", async () => {
    const origRequest = http.request;
    let simulateUnreachable = true;
    const VALID_TOKEN = "vb_recovered_token_12345";

    http.request = function mockRequest(options, cb) {
      const reqStream = new PassThrough();
      reqStream.on("data", () => {});
      reqStream.on("end", () => {
        if (simulateUnreachable) {
          const err = Object.assign(new Error("connect ECONNREFUSED 10.0.0.40:47990"), {
            code: "ECONNREFUSED",
          });
          process.nextTick(() => reqStream.emit("error", err));
          return;
        }
        const resStream = new PassThrough();
        resStream.headers = { "content-type": "application/json" };
        if (options.path === "/api/apps" && options.headers.Authorization === `Bearer ${VALID_TOKEN}`) {
          resStream.statusCode = 200;
          cb(resStream);
          resStream.end(JSON.stringify({ apps: [{ name: "Desktop" }] }));
        } else {
          resStream.statusCode = 401;
          cb(resStream);
          resStream.end(JSON.stringify({ error: "Unauthorized" }));
        }
      });
      return reqStream;
    };

    const bridge = createBridgeServer({
      listenHost: "127.0.0.1",
      listenPort: 47991,
      upstreamTarget: "http://10.0.0.40:47990",
      hostName: "GAMING-PC",
    });

    try {
      const start = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_START_PATH,
        body: { deviceName: "Living Room TV", clientPlatform: "tizen" },
      });
      assert.equal(start.status, 200);
      const { pin, deviceCode } = start.json;

      // Hit unreachable upstream 6 times in a row (> 5 max PIN attempts)
      for (let i = 0; i < 6; i += 1) {
        const res = await invokeHttp(bridge.server, {
          method: "POST",
          url: PAIR_APPROVE_PATH,
          body: { pin, mode: "token", token: VALID_TOKEN },
        });
        assert.equal(res.status, 502, `Expected 502 on attempt ${i + 1}`);
        assert.equal(res.json.ok, false);
        assert.equal(res.json.attemptsRemaining, 5, "502 unreachable must not decrement attemptsRemaining");
        assert.ok(res.json.error.includes("ECONNREFUSED"));
      }

      // Session must still be pending (NOT locked)
      const pollStillPending = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_POLL_PATH,
        body: { deviceCode },
      });
      assert.equal(pollStillPending.json.status, "pending");

      // Once Vibepollo comes back online, the same PIN still approves cleanly
      simulateUnreachable = false;
      const approved = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_APPROVE_PATH,
        body: { pin, mode: "token", token: VALID_TOKEN },
      });
      assert.equal(approved.status, 200);
      assert.equal(approved.json.ok, true);

      const claimed = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_POLL_PATH,
        body: { deviceCode },
      });
      assert.deepEqual(claimed.json, {
        status: "approved",
        token: VALID_TOKEN,
        hostName: "GAMING-PC",
      });

      // Single-use atomic deletion verified
      const replay = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_POLL_PATH,
        body: { deviceCode },
      });
      assert.deepEqual(replay.json, { status: "expired" });
    } finally {
      http.request = origRequest;
      bridge.server.close();
    }
  });

  it("supports credentials auto-mint, saved host token, 5-attempt lockout, and 300s TTL", async () => {
    const origRequest = http.request;
    const MINTED_TOKEN = "vb_minted_test_token_999";
    const SAVED_TOKEN = "vb_saved_test_token_888";

    http.request = function mockRequest(options, cb) {
      const reqStream = new PassThrough();
      reqStream.on("data", () => {});
      reqStream.on("end", () => {
        const resStream = new PassThrough();
        resStream.headers = { "content-type": "application/json" };
        if (options.path === "/api/token" && options.method === "POST") {
          const expected = "Basic " + Buffer.from("admin:correctpass").toString("base64");
          if (options.headers.Authorization === expected) {
            resStream.statusCode = 200;
            cb(resStream);
            resStream.end(JSON.stringify({ token: MINTED_TOKEN }));
          } else {
            resStream.statusCode = 401;
            cb(resStream);
            resStream.end(JSON.stringify({ error: "Unauthorized" }));
          }
          return;
        }
        if (options.path === "/api/apps" && options.method === "GET") {
          if (options.headers.Authorization === `Bearer ${SAVED_TOKEN}`) {
            resStream.statusCode = 200;
            cb(resStream);
            resStream.end(JSON.stringify({ apps: [] }));
          } else {
            resStream.statusCode = 401;
            cb(resStream);
            resStream.end(JSON.stringify({ error: "Unauthorized" }));
          }
          return;
        }
        resStream.statusCode = 404;
        cb(resStream);
        resStream.end("{}");
      });
      return reqStream;
    };

    const tmpTokenFile = path.join(os.tmpdir(), `voidlink-bridge-unit-${Date.now()}.json`);
    let fakeNow = 1_700_000_000_000;
    const bridge = createBridgeServer({
      listenHost: "127.0.0.1",
      listenPort: 47991,
      upstreamTarget: "http://127.0.0.1:47990",
      hostName: "GAMING-PC",
      tokenFilePath: tmpTokenFile,
      now: () => fakeNow,
    });

    try {
      // Credentials auto-mint
      const s1 = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_START_PATH,
        body: { deviceName: "Bedroom TV" },
      });
      const okCreds = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_APPROVE_PATH,
        body: { pin: s1.json.pin, mode: "credentials", username: "admin", password: "correctpass" },
      });
      assert.equal(okCreds.status, 200);
      const claim1 = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_POLL_PATH,
        body: { deviceCode: s1.json.deviceCode },
      });
      assert.equal(claim1.json.token, MINTED_TOKEN);

      // Saved host bridge-token.json one-tap approval
      fs.writeFileSync(tmpTokenFile, JSON.stringify({ token: SAVED_TOKEN }), "utf8");
      const s2 = await invokeHttp(bridge.server, { method: "POST", url: PAIR_START_PATH, body: {} });
      assert.equal(s2.json.hasSavedHostToken, true);
      const okSaved = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_APPROVE_PATH,
        body: { pin: s2.json.pin, mode: "saved" },
      });
      assert.equal(okSaved.status, 200);
      const claim2 = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_POLL_PATH,
        body: { deviceCode: s2.json.deviceCode },
      });
      assert.equal(claim2.json.token, SAVED_TOKEN);

      // 5 wrong-PIN attempts trigger lockout
      const s3 = await invokeHttp(bridge.server, { method: "POST", url: PAIR_START_PATH, body: {} });
      const wrongPin = s3.json.pin === "9999" ? "0000" : "9999";
      for (let i = 1; i <= 4; i += 1) {
        const bad = await invokeHttp(bridge.server, {
          method: "POST",
          url: PAIR_APPROVE_PATH,
          body: { pin: wrongPin, mode: "saved" },
        });
        assert.equal(bad.status, 400);
        assert.equal(bad.json.attemptsRemaining, 5 - i);
      }
      const locked = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_APPROVE_PATH,
        body: { pin: wrongPin, mode: "saved" },
      });
      assert.equal(locked.status, 429);
      assert.equal(locked.json.errorCode, "LOCKED");
      const pollLocked = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_POLL_PATH,
        body: { deviceCode: s3.json.deviceCode },
      });
      assert.deepEqual(pollLocked.json, { status: "locked" });

      // 300s TTL expiration
      const s4 = await invokeHttp(bridge.server, { method: "POST", url: PAIR_START_PATH, body: {} });
      fakeNow += 301_000;
      const pollExpired = await invokeHttp(bridge.server, {
        method: "POST",
        url: PAIR_POLL_PATH,
        body: { deviceCode: s4.json.deviceCode },
      });
      assert.deepEqual(pollExpired.json, { status: "expired" });
    } finally {
      http.request = origRequest;
      fs.rmSync(tmpTokenFile, { force: true });
      bridge.server.close();
    }
  });

  it("returns split Bridge vs. Vibepollo health on GET /vibepollo-bridge/ping when :47990 is up vs. down", async () => {
    const origRequest = http.request;
    let upstreamUp = true;

    http.request = function mockPingProbe(options, cb) {
      const reqStream = new PassThrough();
      reqStream.on("data", () => {});
      reqStream.on("end", () => {
        if (!upstreamUp) {
          const err = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:47990"), {
            code: "ECONNREFUSED",
          });
          process.nextTick(() => reqStream.emit("error", err));
          return;
        }
        const resStream = new PassThrough();
        resStream.statusCode = 200;
        resStream.headers = { "content-type": "application/json" };
        cb(resStream);
        resStream.end(JSON.stringify({ activeSessions: 0 }));
      });
      return reqStream;
    };

    const bridge = createBridgeServer({
      listenHost: "127.0.0.1",
      listenPort: 47991,
      upstreamTarget: "http://127.0.0.1:47990",
      hostName: "GAMING-PC",
      pingProbeTimeoutMs: 400,
    });

    try {
      // 1. Upstream Vibepollo :47990 UP
      upstreamUp = true;
      const upRes = await invokeHttp(bridge.server, {
        method: "GET",
        url: BRIDGE_PING_PATH,
      });
      assert.equal(upRes.status, 200);
      assert.deepEqual(upRes.json, {
        bridge: "ok",
        vibepollo: {
          reachable: true,
          port: 47990,
          statusCode: 200,
        },
        hostname: "GAMING-PC",
        port: 47991,
      });

      // 2. Upstream Vibepollo :47990 DOWN (Bridge still healthy)
      upstreamUp = false;
      const downRes = await invokeHttp(bridge.server, {
        method: "GET",
        url: BRIDGE_PING_PATH,
      });
      assert.equal(downRes.status, 200);
      assert.deepEqual(downRes.json, {
        bridge: "ok",
        vibepollo: {
          reachable: false,
          port: 47990,
          reason: "ECONNREFUSED",
        },
        hostname: "GAMING-PC",
        port: 47991,
      });
    } finally {
      http.request = origRequest;
      bridge.server.close();
    }
  });
});
