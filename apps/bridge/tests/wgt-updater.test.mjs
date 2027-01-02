import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import {
  ADMIN_CSRF_HEADER,
  ADMIN_STATUS_PATH,
  ADMIN_WGT_APPLY_UPDATE_PATH,
  ADMIN_WGT_CHECK_UPDATE_PATH,
  createBridgeServer,
} from "../vibepollo-lan-bridge.mjs";
import {
  applyLatestWgtUpdate,
  assertTrustedGitHubHttpsUrl,
  checkLatestWgtRelease,
  compareSemver,
  parseSha256SumsText,
  resolveUnsignedWgtInfo,
  writeZipEntries,
} from "../deployer/index.mjs";

function makeValidWgtBuffer(version) {
  return writeZipEntries([
    {
      name: "config.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          `<widget id="https://github.com/cynthia-play/cynthia" version="${version}" xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets">` +
          '<content src="index.html"/><icon src="icon.png"/><name>Cynthia</name>' +
          '<tizen:application id="CynthiaPly.Cynthia" package="CynthiaPly" required_version="6.5"/>' +
          "</widget>",
        "utf8"
      ),
    },
    { name: "index.html", data: Buffer.from(`<!doctype html><html><body>v${version}</body></html>`, "utf8") },
    { name: "icon.png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  ]);
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function makeMockGitHubHttps(routes) {
  return (opts, cb) => {
    const req = new EventEmitter();
    req.destroy = (err) => {
      if (err) queueMicrotask(() => req.emit("error", err));
    };
    req.end = () => {
      const fullUrl = `https://${opts.hostname}${opts.path}`;
      const handler = routes[fullUrl];
      queueMicrotask(() => {
        const res = new PassThrough();
        if (!handler) {
          res.statusCode = 404;
          res.headers = {};
          cb(res);
          res.end("Not Found");
          return;
        }
        res.statusCode = handler.status || 200;
        res.headers = handler.headers || {};
        cb(res);
        res.end(handler.body || "");
      });
    };
    return req;
  };
}

function invokeHttp(server, { method, url, body, remoteAddress = "127.0.0.1", headers = {} }) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.headers = { host: "127.0.0.1:47991", ...headers };
    req.socket = { remoteAddress };

    const chunks = [];
    const res = new EventEmitter();
    res.headersSent = false;
    res.statusCode = 200;
    res.headers = {};
    res.writeHead = (code, hdrs) => {
      res.statusCode = code;
      res.headers = hdrs || {};
      res.headersSent = true;
    };
    res.write = (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
    res.end = (c) => {
      if (c !== undefined) res.write(c);
      const text = Buffer.concat(chunks).toString("utf8");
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

describe("@cynthia/bridge offline .wgt resolution precedence", () => {
  it("resolves CYNTHIA_WGT_PATH override > newer verified cache > bundled assets/CynthiaTizen.wgt > newer bundled upgrade", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cynthia-wgt-prec-"));
    const runtimeDir = path.join(tmpDir, "runtime");
    const assetsDir = path.join(runtimeDir, "assets");
    const cacheDir = path.join(tmpDir, "cache");
    const overrideFile = path.join(tmpDir, "custom.wgt");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.mkdirSync(cacheDir, { recursive: true });

    try {
      // 1. Bundled offline assets/CynthiaTizen.wgt (v1.0.0)
      fs.writeFileSync(path.join(assetsDir, "CynthiaTizen.wgt"), makeValidWgtBuffer("1.0.0"));
      const rBundled = resolveUnsignedWgtInfo({ runtimeDir, cacheDir });
      assert.equal(rBundled.available, true);
      assert.equal(rBundled.source, "bundled");
      assert.equal(rBundled.version, "1.0.0");

      // 2. Newer cached update (v1.2.0) wins over bundled v1.0.0
      fs.writeFileSync(path.join(cacheDir, "CynthiaTizen.wgt"), makeValidWgtBuffer("1.2.0"));
      const rCached = resolveUnsignedWgtInfo({ runtimeDir, cacheDir });
      assert.equal(rCached.available, true);
      assert.equal(rCached.source, "cached-update");
      assert.equal(rCached.version, "1.2.0");

      // 3. Newer bundled installer upgrade (v1.3.0) wins automatically over stale cached v1.2.0
      fs.writeFileSync(path.join(assetsDir, "CynthiaTizen.wgt"), makeValidWgtBuffer("1.3.0"));
      const rUpgradedBundle = resolveUnsignedWgtInfo({ runtimeDir, cacheDir });
      assert.equal(rUpgradedBundle.source, "bundled");
      assert.equal(rUpgradedBundle.version, "1.3.0");

      // 4. Explicit overridePath always wins
      fs.writeFileSync(overrideFile, makeValidWgtBuffer("0.9.9"));
      const rOverride = resolveUnsignedWgtInfo({ runtimeDir, cacheDir, overridePath: overrideFile });
      assert.equal(rOverride.source, "override");
      assert.equal(rOverride.version, "0.9.9");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("compares semver strings and parses SHA256SUMS.txt accurately", () => {
    assert.equal(compareSemver("v1.2.0", "1.1.9"), 1);
    assert.equal(compareSemver("1.2.0-rc.1", "1.2.0"), 0);
    assert.equal(compareSemver("0.3.1", "1.0.0"), -1);

    const hash = "a".repeat(64);
    const sums = `${"b".repeat(64)}  Cynthia-Bridge-Setup-x64.exe\n${hash}  *CynthiaTizen.wgt\n`;
    assert.equal(parseSha256SumsText(sums, "CynthiaTizen.wgt"), hash);
    assert.equal(parseSha256SumsText("invalid line", "CynthiaTizen.wgt"), null);
    assert.throws(() => assertTrustedGitHubHttpsUrl("http://github.com/cynthia-play/cynthia"), /UNTRUSTED|non-HTTPS/i);
    assert.throws(() => assertTrustedGitHubHttpsUrl("https://evil.example.com/a.wgt"), /untrusted/i);
  });
});

describe("@cynthia/bridge verified GitHub Releases .wgt updater & admin routes", () => {
  it("downloads over trusted GitHub redirects, verifies SHA-256 + PKZIP, and serves via loopback admin routes with CSRF guard", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cynthia-wgt-upd-"));
    const cacheDir = path.join(tmpDir, "wgt-cache");
    const certDir = path.join(tmpDir, "certs");

    const v2Wgt = makeValidWgtBuffer("2.1.0");
    const v2Hash = sha256Hex(v2Wgt);
    const releaseJson = JSON.stringify({
      tag_name: "v2.1.0",
      html_url: "https://github.com/cynthia-play/cynthia/releases/tag/v2.1.0",
      published_at: "2026-12-30T12:00:00Z",
      assets: [
        {
          name: "CynthiaTizen.wgt",
          browser_download_url:
            "https://github.com/cynthia-play/cynthia/releases/download/v2.1.0/CynthiaTizen.wgt",
        },
        {
          name: "SHA256SUMS.txt",
          browser_download_url:
            "https://github.com/cynthia-play/cynthia/releases/download/v2.1.0/SHA256SUMS.txt",
        },
      ],
    });

    const mockHttps = makeMockGitHubHttps({
      "https://api.github.com/repos/cynthia-play/cynthia/releases/latest": {
        status: 200,
        body: releaseJson,
      },
      "https://github.com/cynthia-play/cynthia/releases/download/v2.1.0/SHA256SUMS.txt": {
        status: 200,
        body: `${v2Hash}  CynthiaTizen.wgt\n`,
      },
      "https://github.com/cynthia-play/cynthia/releases/download/v2.1.0/CynthiaTizen.wgt": {
        status: 302,
        headers: {
          location: "https://objects.githubusercontent.com/github-production-release-asset/v2.1.0/CynthiaTizen.wgt",
        },
      },
      "https://objects.githubusercontent.com/github-production-release-asset/v2.1.0/CynthiaTizen.wgt": {
        status: 200,
        body: v2Wgt,
      },
    });

    const origHttpRequest = http.request;
    http.request = function mockPing(_opts, cb) {
      const req = new PassThrough();
      req.on("data", () => {});
      req.on("end", () => {
        const res = new PassThrough();
        res.statusCode = 200;
        cb(res);
        res.end("{}");
      });
      return req;
    };

    const bridge = createBridgeServer({
      listenHost: "0.0.0.0",
      listenPort: 47991,
      upstreamTarget: "http://127.0.0.1:47990",
      hostName: "GAMING-PC",
      certStoreDir: certDir,
      wgtCacheDir: cacheDir,
      githubHttpsRequest: mockHttps,
    });

    try {
      // 1. Non-loopback LAN IP and missing CSRF MUST receive 403 Forbidden
      const lanDenied = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_WGT_CHECK_UPDATE_PATH,
        remoteAddress: "192.168.1.50",
        headers: { [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken },
        body: {},
      });
      assert.equal(lanDenied.status, 403);

      const noCsrfDenied = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_WGT_APPLY_UPDATE_PATH,
        remoteAddress: "127.0.0.1",
        body: {},
      });
      assert.equal(noCsrfDenied.status, 403);
      assert.equal(noCsrfDenied.json.errorCode, "INVALID_CSRF");

      // 2. Loopback check-update reports v2.1.0 available
      const checkRes = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_WGT_CHECK_UPDATE_PATH,
        remoteAddress: "127.0.0.1",
        headers: { [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken },
        body: {},
      });
      assert.equal(checkRes.status, 200);
      assert.equal(checkRes.json.ok, true);
      assert.equal(checkRes.json.latestVersion, "2.1.0");
      assert.equal(checkRes.json.updateAvailable, true);

      // 3. Loopback apply-update downloads, verifies SHA-256 + PKZIP, and saves to cacheDir
      const applyRes = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_WGT_APPLY_UPDATE_PATH,
        remoteAddress: "127.0.0.1",
        headers: { [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken },
        body: {},
      });
      assert.equal(applyRes.status, 200);
      assert.equal(applyRes.json.ok, true);
      assert.equal(applyRes.json.version, "2.1.0");
      assert.equal(applyRes.json.sha256, v2Hash);
      assert.ok(fs.existsSync(path.join(cacheDir, "CynthiaTizen.wgt")));

      // 4. Subsequent admin/status resolves the verified cached v2.1.0 automatically
      const statusRes = await invokeHttp(bridge.server, {
        method: "GET",
        url: ADMIN_STATUS_PATH,
        remoteAddress: "127.0.0.1",
      });
      assert.equal(statusRes.status, 200);
      assert.equal(statusRes.json.wgt.available, true);
      assert.equal(statusRes.json.wgt.version, "2.1.0");
      assert.equal(statusRes.json.wgt.source, "cached-update");
    } finally {
      http.request = origHttpRequest;
      bridge.server.closeAllConnections?.();
      bridge.server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects SHA-256 mismatch, invalid ZIP archives, and untrusted redirects without writing to disk", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cynthia-wgt-fail-"));
    const cacheDir = path.join(tmpDir, "wgt-cache");

    const releasePayload = (wgtUrl) =>
      JSON.stringify({
        tag_name: "v9.0.0",
        assets: [
          { name: "CynthiaTizen.wgt", browser_download_url: wgtUrl },
          {
            name: "SHA256SUMS.txt",
            browser_download_url:
              "https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/SHA256SUMS.txt",
          },
        ],
      });

    try {
      // 1. SHA-256 mismatch -> WGT_SHA256_MISMATCH, zero files written
      const realWgt = makeValidWgtBuffer("9.0.0");
      const badHashHttps = makeMockGitHubHttps({
        "https://api.github.com/repos/cynthia-play/cynthia/releases/latest": {
          body: releasePayload("https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/CynthiaTizen.wgt"),
        },
        "https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/SHA256SUMS.txt": {
          body: `${"0".repeat(64)}  CynthiaTizen.wgt\n`,
        },
        "https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/CynthiaTizen.wgt": {
          body: realWgt,
        },
      });
      await assert.rejects(
        () => applyLatestWgtUpdate({ cacheDir, httpsRequest: badHashHttps }),
        (err) => err.code === "WGT_SHA256_MISMATCH"
      );
      assert.equal(fs.existsSync(path.join(cacheDir, "CynthiaTizen.wgt")), false);

      // 2. Matching SHA-256 but invalid ZIP (missing config.xml) -> WGT_INVALID_ARCHIVE, zero files written
      const badZip = writeZipEntries([{ name: "README.txt", data: Buffer.from("not a wgt") }]);
      const badZipHttps = makeMockGitHubHttps({
        "https://api.github.com/repos/cynthia-play/cynthia/releases/latest": {
          body: releasePayload("https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/CynthiaTizen.wgt"),
        },
        "https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/SHA256SUMS.txt": {
          body: `${sha256Hex(badZip)}  CynthiaTizen.wgt\n`,
        },
        "https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/CynthiaTizen.wgt": {
          body: badZip,
        },
      });
      await assert.rejects(
        () => applyLatestWgtUpdate({ cacheDir, httpsRequest: badZipHttps }),
        (err) => err.code === "WGT_INVALID_ARCHIVE"
      );
      assert.equal(fs.existsSync(path.join(cacheDir, "CynthiaTizen.wgt")), false);

      // 3. Untrusted redirect target -> UNTRUSTED_URL, zero files written
      const badRedirectHttps = makeMockGitHubHttps({
        "https://api.github.com/repos/cynthia-play/cynthia/releases/latest": {
          body: releasePayload("https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/CynthiaTizen.wgt"),
        },
        "https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/SHA256SUMS.txt": {
          body: `${sha256Hex(realWgt)}  CynthiaTizen.wgt\n`,
        },
        "https://github.com/cynthia-play/cynthia/releases/download/v9.0.0/CynthiaTizen.wgt": {
          status: 302,
          headers: { location: "https://evil.example.com/CynthiaTizen.wgt" },
        },
      });
      await assert.rejects(
        () => applyLatestWgtUpdate({ cacheDir, httpsRequest: badRedirectHttps }),
        (err) => err.code === "UNTRUSTED_URL"
      );
      assert.equal(fs.existsSync(path.join(cacheDir, "CynthiaTizen.wgt")), false);

      // Verify checkLatestWgtRelease standalone works
      const checked = await checkLatestWgtRelease({
        currentVersion: "1.0.0",
        httpsRequest: badHashHttps,
      });
      assert.equal(checked.latestVersion, "9.0.0");
      assert.equal(checked.updateAvailable, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
