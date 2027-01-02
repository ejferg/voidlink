import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import vm from "node:vm";
import { gunzipSync, gzipSync } from "node:zlib";

import {
  ADMIN_CSRF_HEADER,
  ADMIN_DASHBOARD_PATH,
  ADMIN_STATUS_PATH,
  ADMIN_WEBOS_DEPLOY_PATH,
  ADMIN_WEBOS_PAIR_PATH,
  ADMIN_WEBOS_PROBE_PATH,
  createBridgeServer,
} from "../vibepollo-lan-bridge.mjs";
import {
  WEBOS_DEFAULT_APP_ID,
  WEBOS_IPK_TMP_PATH,
  buildArArchive,
  buildTarArchive,
  buildWebOsSshArgs,
  createWebOsKeyStore,
  decryptWebOsPrivateKey,
  deployIpkToWebOsTv,
  injectBootstrapHostIntoIpk,
  inspectIpkMetadata,
  parseArArchive,
  parseTarArchive,
  parseWebOsLunaInstallOutput,
  renderAdminDashboardPage,
  resolveIpkInfo,
} from "../deployer/index.mjs";

function makeSampleIpkBuffer(version = "1.2.0", appId = WEBOS_DEFAULT_APP_ID) {
  const appRoot = `./usr/palm/applications/${appId}`;
  const appInfoBuf = Buffer.from(
    JSON.stringify(
      {
        id: appId,
        version,
        vendor: "Cynthia",
        type: "web",
        main: "index.html",
        title: "Cynthia",
        icon: "icon.png",
        largeIcon: "largeIcon.png",
        disableBackHistoryAPI: true,
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
  const indexHtmlBuf = Buffer.from(
    '<!doctype html><html><head><title>Cynthia-webOS</title></head><body><script defer src="./assets/app.js"></script></body></html>',
    "utf8"
  );
  const controlBuf = Buffer.from(
    [
      `Package: ${appId}`,
      `Version: ${version}`,
      "Section: misc",
      "Priority: optional",
      "Architecture: all",
      `Installed-Size: ${appInfoBuf.length + indexHtmlBuf.length}`,
      "Maintainer: Cynthia <cynthia-play@users.noreply.github.com>",
      "Description: Cynthia LG webOS client",
      "webOS-Package-Format-Version: 2",
      "",
    ].join("\n"),
    "utf8"
  );

  const controlTarGz = gzipSync(
    buildTarArchive([{ name: "./control", type: "file", content: controlBuf }])
  );
  const dataTarGz = gzipSync(
    buildTarArchive([
      { name: "./usr", type: "dir" },
      { name: "./usr/palm", type: "dir" },
      { name: "./usr/palm/applications", type: "dir" },
      { name: appRoot, type: "dir" },
      { name: `${appRoot}/appinfo.json`, type: "file", content: appInfoBuf },
      { name: `${appRoot}/index.html`, type: "file", content: indexHtmlBuf },
    ])
  );

  return buildArArchive([
    { name: "debian-binary", content: Buffer.from("2.0\n", "ascii") },
    { name: "control.tar.gz", content: controlTarGz },
    { name: "data.tar.gz", content: dataTarGz },
  ]);
}

function makeEncryptedRsaPem(passphrase) {
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: {
      type: "pkcs8",
      format: "pem",
      cipher: "aes-256-cbc",
      passphrase,
    },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return privateKey;
}

async function invokeServer(server, { method = "GET", url = "/", remoteAddress = "127.0.0.1", headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = new PassThrough();
    /** @type {any} */ (req).method = method;
    /** @type {any} */ (req).url = url;
    /** @type {any} */ (req).headers = Object.assign({ host: "127.0.0.1:47991" }, headers);
    /** @type {any} */ (req).socket = { remoteAddress };

    let statusCode = 200;
    /** @type {Record<string, string>} */
    const respHeaders = {};
    const chunks = [];
    const res = {
      headersSent: false,
      writeHead(code, hdrs) {
        statusCode = code;
        res.headersSent = true;
        if (hdrs) {
          for (const [k, v] of Object.entries(hdrs)) {
            respHeaders[k.toLowerCase()] = String(v);
          }
        }
        return res;
      },
      setHeader(k, v) {
        respHeaders[k.toLowerCase()] = String(v);
      },
      write(chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        return true;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        res.headersSent = true;
        resolve({
          statusCode,
          headers: respHeaders,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      },
    };

    try {
      server.emit("request", req, res);
      if (body !== null && body !== undefined) {
        req.end(typeof body === "string" ? body : JSON.stringify(body));
      } else {
        req.end();
      }
    } catch (err) {
      reject(err);
    }
  });
}

describe("@cynthia/bridge LG webOS .ipk resolver, Auto-Pair SSH deployer & /admin routes", () => {
  it("inspects .ipk metadata, injects bootstrap-host.json in memory, and resolves override/bundled precedence", () => {
    const sampleIpk = makeSampleIpkBuffer("1.5.0");
    const meta = inspectIpkMetadata(sampleIpk);
    assert.equal(meta.appId, "io.github.cynthiaplay.cynthia");
    assert.equal(meta.version, "1.5.0");
    assert.equal(meta.disableBackHistoryAPI, true);

    const injected = injectBootstrapHostIntoIpk(sampleIpk, {
      version: 1,
      id: "vp:http://10.0.0.40:47991",
      name: "Gaming PC",
      backend: "vibepollo_native",
      baseUrl: "http://10.0.0.40:47991",
      apiToken: "tok_webos_secret_123",
    });
    assert.equal(injected.injectedBootstrap, true);
    assert.equal(injected.appId, "io.github.cynthiaplay.cynthia");

    // Confirm bootstrap-host.json is inside data.tar.gz and Installed-Size increased
    const arMembers = parseArArchive(injected.ipkBuffer);
    const dataEntries = parseTarArchive(
      gunzipSync(arMembers.find((m) => m.name === "data.tar.gz").content)
    );
    const bootEntry = dataEntries.find(
      (e) => e.name === "./usr/palm/applications/io.github.cynthiaplay.cynthia/bootstrap-host.json"
    );
    assert.ok(bootEntry, "Expected bootstrap-host.json inside .ipk data.tar.gz");
    const parsedBoot = JSON.parse(bootEntry.content.toString("utf8"));
    assert.equal(parsedBoot.apiToken, "tok_webos_secret_123");
    assert.equal(parsedBoot.baseUrl, "http://10.0.0.40:47991");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cynthia-ipk-resolve-"));
    try {
      const assetsDir = path.join(tmpDir, "assets");
      fs.mkdirSync(assetsDir, { recursive: true });
      fs.writeFileSync(path.join(assetsDir, "CynthiaWebOS.ipk"), sampleIpk);

      const resolved = resolveIpkInfo({ runtimeDir: tmpDir, cacheDir: path.join(tmpDir, "cache") });
      assert.equal(resolved.available, true);
      assert.equal(resolved.source, "bundled");
      assert.equal(resolved.version, "1.5.0");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("decrypts LG Developer Mode RSA keys, rejects wrong passphrases safely, and runs full deploy pipeline", async () => {
    const passphrase = "AB12CD";
    const encryptedPem = makeEncryptedRsaPem(passphrase);

    const decrypted = decryptWebOsPrivateKey(encryptedPem, passphrase);
    assert.ok(decrypted.includes("BEGIN PRIVATE KEY"));

    assert.throws(
      () => decryptWebOsPrivateKey(encryptedPem, "WRONG9"),
      (err) => {
        assert.equal(err.code, "INVALID_PASSPHRASE");
        assert.equal(err.message.includes("WRONG9"), false, "Must never echo passphrase");
        return true;
      }
    );

    const sshArgs = buildWebOsSshArgs({
      tvIp: "10.0.0.72",
      keyPath: "/tmp/key.pem",
      remoteCommand: "id",
    });
    assert.ok(sshArgs.includes("PubkeyAcceptedAlgorithms=+ssh-rsa"));
    assert.ok(sshArgs.includes("prisoner@10.0.0.72"));

    assert.equal(
      parseWebOsLunaInstallOutput('{"returnValue":true}\n{"details":{"state":"installed"}}', "").ok,
      true
    );
    assert.equal(
      parseWebOsLunaInstallOutput('{"returnValue":false,"errorText":"Insufficient storage"}', "").ok,
      false
    );

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cynthia-webos-deploy-"));
    try {
      const keyStore = createWebOsKeyStore({ dir: path.join(tmpDir, "keys") });
      const sampleIpk = makeSampleIpkBuffer("1.0.0");
      /** @type {Array<{ cmd: string, bytes: number }>} */
      const sshCalls = [];
      /** @type {string[]} */
      const phases = [];

      const res = await deployIpkToWebOsTv({
        tvIp: "10.0.0.72",
        passphrase,
        ipkBuffer: sampleIpk,
        bootstrapHost: {
          version: 1,
          id: "vp:http://10.0.0.40:47991",
          name: "Gaming PC",
          backend: "vibepollo_native",
          baseUrl: "http://10.0.0.40:47991",
          apiToken: "tok_secret_xyz",
        },
        launchAfterInstall: true,
        keyStore,
        fetchKeyFn: async (ip) => {
          assert.equal(ip, "10.0.0.72");
          return encryptedPem;
        },
        sshRunner: async (opts) => {
          sshCalls.push({
            cmd: opts.remoteCommand,
            bytes: opts.stdinBuffer ? opts.stdinBuffer.length : 0,
          });
          if (opts.remoteCommand.includes("cat >")) {
            assert.ok(opts.stdinBuffer && opts.stdinBuffer.length > sampleIpk.length);
            return { code: 0, stdout: "", stderr: "" };
          }
          if (opts.remoteCommand.includes("appInstallService/dev/install")) {
            return {
              code: 0,
              stdout: '{"returnValue":true}\n{"statusValue":30,"details":{"state":"installed"}}',
              stderr: "",
            };
          }
          if (opts.remoteCommand.includes("applicationManager/launch")) {
            return { code: 0, stdout: '{"returnValue":true}', stderr: "" };
          }
          return { code: 1, stdout: "", stderr: "unexpected command" };
        },
        onProgress: (ev) => phases.push(ev.phase),
      });

      assert.equal(res.appId, "io.github.cynthiaplay.cynthia");
      assert.equal(res.injectedBootstrap, true);
      assert.equal(res.launched, true);
      assert.equal(res.remotePath, WEBOS_IPK_TMP_PATH);
      assert.deepEqual(phases, [
        "connecting",
        "fetching_key",
        "preparing_ipk",
        "uploading",
        "installing",
        "launching",
        "complete",
      ]);
      assert.equal(sshCalls.length, 3);
      assert.deepEqual(keyStore.listPairedIps(), ["10.0.0.72"]);

      // Reject non-RFC1918 public IP
      await assert.rejects(
        () =>
          deployIpkToWebOsTv({
            tvIp: "8.8.8.8",
            passphrase,
            ipkBuffer: sampleIpk,
            keyStore,
          }),
        /RFC1918/i
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("wires /admin webOS status, probe, pair, and SSE deploy routes with loopback + CSRF protection", async () => {
    // 1. Validate rendered /admin dashboard inline JS parses cleanly
    const html = renderAdminDashboardPage({
      hostName: "Gaming-PC",
      listenPort: 47991,
      csrfToken: "csrf-test",
    });
    assert.ok(html.includes("LG webOS TVs &amp; Smart Monitors"));
    assert.ok(html.includes("CynthiaWebOS.ipk Payload"));
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, "Expected inline script in admin dashboard HTML");
    assert.doesNotThrow(() => new vm.Script(scriptMatch[1]));

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cynthia-webos-admin-"));
    try {
      const ipkPath = path.join(tmpDir, "CynthiaWebOS.ipk");
      fs.writeFileSync(ipkPath, makeSampleIpkBuffer("1.1.0"));
      const tokenFile = path.join(tmpDir, "bridge-token.json");
      fs.writeFileSync(tokenFile, JSON.stringify({ token: "tok_saved_host_456" }), "utf8");

      const passphrase = "ZX98CV";
      const encryptedPem = makeEncryptedRsaPem(passphrase);

      const bridge = createBridgeServer({
        listenPort: 47991,
        hostName: "Gaming-PC",
        tokenFilePath: tokenFile,
        certStoreDir: path.join(tmpDir, "certs"),
        ipkPath,
        ipkCacheDir: path.join(tmpDir, "ipk-cache"),
        webosKeysDir: path.join(tmpDir, "webos-keys"),
        webosProbePortFn: async (ip, port) => ip === "10.0.0.72" && (port === 9922 || port === 9991),
        webosFetchKeyFn: async () => encryptedPem,
        webosSshRunner: async (opts) => {
          if (opts.remoteCommand.includes("dev/install")) {
            return { code: 0, stdout: '{"returnValue":true,"details":{"state":"installed"}}', stderr: "" };
          }
          return { code: 0, stdout: '{"returnValue":true}', stderr: "" };
        },
      });

      const csrf = bridge.adminCsrfToken;
      const adminHeaders = { [ADMIN_CSRF_HEADER]: csrf, "content-type": "application/json" };

      // Non-loopback client MUST be rejected with 403
      const lanDenied = await invokeServer(bridge.server, {
        method: "GET",
        url: ADMIN_DASHBOARD_PATH,
        remoteAddress: "10.0.0.99",
      });
      assert.equal(lanDenied.statusCode, 403);

      // Status reports CynthiaWebOS.ipk metadata without leaking keys
      const statusRes = await invokeServer(bridge.server, {
        method: "GET",
        url: ADMIN_STATUS_PATH,
        headers: adminHeaders,
      });
      assert.equal(statusRes.statusCode, 200);
      const statusJson = JSON.parse(statusRes.body);
      assert.equal(statusJson.ipk.available, true);
      assert.equal(statusJson.ipk.version, "1.1.0");
      assert.equal(statusJson.ipk.appId, "io.github.cynthiaplay.cynthia");
      assert.deepEqual(statusJson.webosPairedIps, []);

      // Probe rejects public IP
      const badProbe = await invokeServer(bridge.server, {
        method: "POST",
        url: ADMIN_WEBOS_PROBE_PATH,
        headers: adminHeaders,
        body: { ip: "1.1.1.1" },
      });
      assert.equal(badProbe.statusCode, 400);

      // Probe valid LAN LG TV
      const goodProbe = await invokeServer(bridge.server, {
        method: "POST",
        url: ADMIN_WEBOS_PROBE_PATH,
        headers: adminHeaders,
        body: { ip: "10.0.0.72" },
      });
      assert.equal(goodProbe.statusCode, 200);
      const probeJson = JSON.parse(goodProbe.body);
      assert.equal(probeJson.tv.sshPortOpen, true);
      assert.equal(probeJson.tv.keyServerOpen, true);

      // Pair with wrong passphrase -> 401
      const badPair = await invokeServer(bridge.server, {
        method: "POST",
        url: ADMIN_WEBOS_PAIR_PATH,
        headers: adminHeaders,
        body: { tvIp: "10.0.0.72", passphrase: "BAD000" },
      });
      assert.equal(badPair.statusCode, 401);

      // Deploy with Auto-Pair streams SSE progress to completion
      const deployRes = await invokeServer(bridge.server, {
        method: "POST",
        url: ADMIN_WEBOS_DEPLOY_PATH,
        headers: adminHeaders,
        body: {
          tvIp: "10.0.0.72",
          lanIp: "10.0.0.40",
          passphrase,
          autoPair: true,
          launchAfterInstall: true,
        },
      });
      assert.equal(deployRes.statusCode, 200);
      assert.ok(deployRes.headers["content-type"].includes("text/event-stream"));
      assert.ok(deployRes.body.includes('"phase":"complete"'));
      assert.equal(deployRes.body.includes(passphrase), false, "SSE must never echo passphrase");
      assert.equal(deployRes.body.includes("tok_saved_host_456"), false, "SSE must never echo token");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
