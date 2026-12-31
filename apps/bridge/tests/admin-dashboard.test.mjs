import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";
import vm from "node:vm";

import {
  ADMIN_CERTS_IMPORT_PATH,
  ADMIN_CERTS_OAUTH_ISSUE_PATH,
  ADMIN_CERTS_OAUTH_URL_PATH,
  ADMIN_CSRF_HEADER,
  ADMIN_DASHBOARD_PATH,
  ADMIN_DEPLOY_PATH,
  ADMIN_STATUS_PATH,
  ADMIN_TVS_SCAN_PATH,
  BRIDGE_PING_PATH,
  createBridgeServer,
} from "../vibepollo-lan-bridge.mjs";
import {
  BOOTSTRAP_HOST_FILENAME,
  SDB_CMD_CLSE,
  SDB_CMD_CNXN,
  SDB_CMD_OKAY,
  SDB_CMD_OPEN,
  SDB_CMD_WRTE,
  SDB_PROTOCOL_VERSION,
  buildPkcs10CsrPem,
  buildWin32Pkcs12ExtractScript,
  createCertStore,
  encodeRsaParamsToPkcs8Pem,
  encodeSdbPacket,
  parseWin32Pkcs12Output,
  readZipEntries,
  renderAdminDashboardPage,
  tryDecodeSdbPacket,
  validatePemKeyCertPair,
  verifyPkcs10CsrPem,
  verifyWgtSignatures,
  writeZipEntries,
} from "../deployer/index.mjs";

// ---------------------------------------------------------------------------
// Test Helpers (Pure-Node Self-Signed Certs, Mock HTTP Invoke & Mock SDB Peer)
// ---------------------------------------------------------------------------

function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag, body) {
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
}
function derSeq(...items) {
  return derTag(0x30, Buffer.concat(items));
}
function derSet(...items) {
  return derTag(0x31, Buffer.concat(items));
}
function derInt(bufOrNum) {
  let buf = Buffer.isBuffer(bufOrNum) ? bufOrNum : Buffer.from([bufOrNum]);
  while (buf.length > 1 && buf[0] === 0 && (buf[1] & 0x80) === 0) buf = buf.subarray(1);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
  return derTag(0x02, buf);
}
function derOid(oidStr) {
  const parts = oidStr.split(".").map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    const tmp = [val & 0x7f];
    val >>>= 7;
    while (val > 0) {
      tmp.unshift(0x80 | (val & 0x7f));
      val >>>= 7;
    }
    out.push(...tmp);
  }
  return derTag(0x06, Buffer.from(out));
}
function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}
function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, "utf8"));
}
function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, "0");
  const s =
    pad(date.getUTCFullYear() % 100) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z";
  return derTag(0x17, Buffer.from(s, "ascii"));
}

function generateTestSelfSignedCertForKey(commonName, keyPairOverride) {
  const pair =
    keyPairOverride || crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const spkiDer = pair.publicKey.export({ type: "spki", format: "der" });
  const keyPem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  const sigAlg = derSeq(derOid("1.2.840.113549.1.1.11"), derTag(0x05, Buffer.alloc(0)));
  const name = derSeq(derSet(derSeq(derOid("2.5.4.3"), derUtf8(commonName))));
  const now = new Date();
  const later = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
  const validity = derSeq(derUtcTime(now), derUtcTime(later));
  const serial = derInt(crypto.randomBytes(8));
  const version = derTag(0xa0, derInt(2));
  const tbsCert = derSeq(version, serial, sigAlg, name, validity, name, spkiDer);

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(tbsCert);
  signer.end();
  const sigBytes = signer.sign(pair.privateKey);
  const fullDer = derSeq(tbsCert, sigAlg, derBitString(sigBytes));
  const b64 = fullDer.toString("base64");
  const certPem =
    "-----BEGIN CERTIFICATE-----\n" +
    b64.match(/.{1,64}/g).join("\n") +
    "\n-----END CERTIFICATE-----\n";
  return { key: keyPem, certs: certPem };
}

/**
 * Extracts the SubjectPublicKeyInfo from a PEM PKCS#10 CSR and signs a test X.509 cert
 * for that exact CSR public key (simulating Samsung's VD Certificate Authority).
 */
function signTestCertFromCsrPem(csrPem, commonName) {
  const caPair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const b64 = csrPem
    .replace(/-----BEGIN CERTIFICATE REQUEST-----/, "")
    .replace(/-----END CERTIFICATE REQUEST-----/, "")
    .replace(/\s+/g, "");
  const der = Buffer.from(b64, "base64");

  // Locate SPKI (SEQUENCE starting with AlgorithmIdentifier OID rsaEncryption 1.2.840.113549.1.1.1)
  const rsaOidBytes = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]);
  const oidIdx = der.indexOf(rsaOidBytes);
  assert.ok(oidIdx > 0, "Expected RSA OID inside CSR");
  // Walk back to enclosing SPKI SEQUENCE header (30 82 xx xx 30 0d 06 09 ...)
  let spkiStart = -1;
  for (let i = oidIdx - 12; i < oidIdx; i += 1) {
    if (i >= 0 && der[i] === 0x30 && der[i + 1] === 0x82 && der[i + 4] === 0x30 && der[i + 5] === 0x0d) {
      spkiStart = i;
      break;
    }
  }
  assert.ok(spkiStart >= 0, "Could not locate SPKI inside CSR");
  const spkiBodyLen = (der[spkiStart + 2] << 8) | der[spkiStart + 3];
  const spkiDer = der.subarray(spkiStart, spkiStart + 4 + spkiBodyLen);

  const sigAlg = derSeq(derOid("1.2.840.113549.1.1.11"), derTag(0x05, Buffer.alloc(0)));
  const subject = derSeq(derSet(derSeq(derOid("2.5.4.3"), derUtf8(commonName))));
  const issuer = derSeq(derSet(derSeq(derOid("2.5.4.3"), derUtf8("Mock Samsung VD CA"))));
  const now = new Date();
  const later = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
  const validity = derSeq(derUtcTime(now), derUtcTime(later));
  const tbsCert = derSeq(derTag(0xa0, derInt(2)), derInt(crypto.randomBytes(8)), sigAlg, issuer, validity, subject, spkiDer);

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(tbsCert);
  signer.end();
  const sigBytes = signer.sign(caPair.privateKey);
  const fullDer = derSeq(tbsCert, sigAlg, derBitString(sigBytes));
  const certB64 = fullDer.toString("base64");
  return (
    "-----BEGIN CERTIFICATE-----\n" +
    certB64.match(/.{1,64}/g).join("\n") +
    "\n-----END CERTIFICATE-----\n"
  );
}

function invokeHttp(
  server,
  { method, url, body, remoteAddress = "127.0.0.1", headers = {} }
) {
  return new Promise((resolve) => {
    const req = new PassThrough();
    req.method = method;
    req.url = url;
    req.headers = { host: "127.0.0.1:47991", ...headers };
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

function makeSampleUnsignedWgtFile(dir) {
  const wgtPath = path.join(dir, "VoidLinkTizen.wgt");
  const buf = writeZipEntries([
    {
      name: "config.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8"?>' +
          '<widget id="http://voidlink-tizen.local/VoidLinkTizen" version="1.0.0" xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets">' +
          '<content src="index.html"/><icon src="icon.png"/><name>VoidLink</name>' +
          '<tizen:application id="VdLnkTz001.VoidLinkTizen" package="VdLnkTz001" required_version="6.5"/>' +
          "</widget>",
        "utf8"
      ),
    },
    { name: "index.html", data: Buffer.from("<!doctype html><html><body>VoidLink</body></html>", "utf8") },
    { name: "icon.png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  ]);
  fs.writeFileSync(wgtPath, buf);
  return wgtPath;
}

function createMockSdbSocketFactory(duidToReturn) {
  const receivedFiles = new Map();
  let nextRemoteId = 200;

  const socketFactory = () => {
    const sock = new EventEmitter();
    sock.destroyed = false;
    let buf = Buffer.alloc(0);
    const activeStreams = new Map();

    const sendPacket = (cmd, arg0, arg1, payload) => {
      if (sock.destroyed) return;
      const frame = encodeSdbPacket(cmd, arg0, arg1, payload);
      queueMicrotask(() => {
        if (!sock.destroyed) sock.emit("data", frame);
      });
    };

    const handleSync = (st, chunk) => {
      st.syncBuf = Buffer.concat([st.syncBuf, chunk]);
      while (st.syncBuf.length >= 8) {
        const tag = st.syncBuf.subarray(0, 4).toString("ascii");
        const val = st.syncBuf.readUInt32LE(4);
        if (tag === "SEND") {
          if (st.syncBuf.length < 8 + val) return;
          st.sendPath = st.syncBuf.subarray(8, 8 + val).toString("utf8").split(",")[0];
          st.fileParts = [];
          st.syncBuf = st.syncBuf.subarray(8 + val);
        } else if (tag === "DATA") {
          if (st.syncBuf.length < 8 + val) return;
          st.fileParts.push(Buffer.from(st.syncBuf.subarray(8, 8 + val)));
          st.syncBuf = st.syncBuf.subarray(8 + val);
        } else if (tag === "DONE") {
          st.syncBuf = st.syncBuf.subarray(8);
          receivedFiles.set(st.sendPath, Buffer.concat(st.fileParts));
          const okBuf = Buffer.alloc(8);
          okBuf.write("OKAY", 0, 4, "ascii");
          okBuf.writeUInt32LE(0, 4);
          sendPacket(SDB_CMD_WRTE, st.remoteId, st.localId, okBuf);
        } else {
          return;
        }
      }
    };

    sock.write = (chunk) => {
      if (sock.destroyed) return false;
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (true) {
        const decoded = tryDecodeSdbPacket(buf);
        if (!decoded) break;
        buf = decoded.rest;
        const { command, arg0, arg1, payload } = decoded.packet;
        if (command === SDB_CMD_CNXN) {
          sendPacket(SDB_CMD_CNXN, SDB_PROTOCOL_VERSION, 65536, "device::SamsungTV\0");
        } else if (command === SDB_CMD_OPEN) {
          const localId = arg0;
          const dest = payload.toString("utf8").replace(/\0+$/, "");
          const remoteId = nextRemoteId++;
          sendPacket(SDB_CMD_OKAY, remoteId, localId);
          if (dest === "sync:") {
            activeStreams.set(remoteId, {
              localId,
              remoteId,
              mode: "sync",
              syncBuf: Buffer.alloc(0),
              sendPath: "",
              fileParts: [],
            });
          } else if (dest.startsWith("shell:")) {
            const cmd = dest.slice(6);
            const lines =
              cmd === "0 getduid"
                ? [`${duidToReturn}\n`]
                : cmd.startsWith("0 was_install")
                  ? [
                      "__return_cb req_id[1] pkg_type[wgt] key[install_percent] val[50]\n",
                      "__return_cb req_id[1] pkg_type[wgt] key[install_percent] val[100]\n",
                      "__return_cb req_id[1] pkg_type[wgt] key[end] val[ok]\n",
                    ]
                  : [""];
            queueMicrotask(() => {
              for (const l of lines) {
                sendPacket(SDB_CMD_WRTE, remoteId, localId, Buffer.from(l, "utf8"));
              }
              sendPacket(SDB_CMD_CLSE, remoteId, localId);
            });
          }
        } else if (command === SDB_CMD_WRTE) {
          const st = activeStreams.get(arg1);
          if (st) {
            sendPacket(SDB_CMD_OKAY, st.remoteId, st.localId);
            if (st.mode === "sync") handleSync(st, payload);
          }
        } else if (command === SDB_CMD_CLSE) {
          activeStreams.delete(arg1);
        }
      }
      return true;
    };
    sock.destroy = () => {
      if (sock.destroyed) return;
      sock.destroyed = true;
      sock.emit("close");
    };
    queueMicrotask(() => {
      if (!sock.destroyed) sock.emit("connect");
    });
    return sock;
  };

  return { socketFactory, receivedFiles };
}

// ---------------------------------------------------------------------------
// 1. Strict Loopback Boundary & CSRF Tests
// ---------------------------------------------------------------------------

describe("@voidlink/bridge strict loopback admin boundary & CSRF guard", () => {
  it("allows loopback (127.0.0.1 / ::1) with valid CSRF, blocks missing/bad CSRF, and rejects LAN & Tailscale with 403 while /ping stays 200", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "voidlink-admin-sec-"));
    const origRequest = http.request;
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
      certStoreDir: path.join(tmpDir, "certs"),
      wgtPath: makeSampleUnsignedWgtFile(tmpDir),
      discoverTvsFn: async () => [],
    });

    try {
      // 1. Loopback GET / (browser Accept: text/html) & GET /vibepollo-bridge/admin succeed
      const rootHtml = await invokeHttp(bridge.server, {
        method: "GET",
        url: "/",
        remoteAddress: "127.0.0.1",
        headers: { accept: "text/html,application/xhtml+xml" },
      });
      assert.equal(rootHtml.status, 200);
      assert.ok(rootHtml.text.includes("VoidLink Bridge"));
      assert.equal(rootHtml.headers["Access-Control-Allow-Origin"], undefined);

      const adminHtml = await invokeHttp(bridge.server, {
        method: "GET",
        url: ADMIN_DASHBOARD_PATH,
        remoteAddress: "::1",
        headers: { host: "[::1]:47991" },
      });
      assert.equal(adminHtml.status, 200);

      // 2. Loopback GET /vibepollo-bridge/admin/status returns 200
      const statusOk = await invokeHttp(bridge.server, {
        method: "GET",
        url: ADMIN_STATUS_PATH,
        remoteAddress: "::ffff:127.0.0.1",
      });
      assert.equal(statusOk.status, 200);
      assert.equal(statusOk.json.ok, true);
      assert.equal(statusOk.json.wgt.available, true);
      assert.equal(statusOk.json.wgt.version, "1.0.0");

      // 3. Missing or wrong CSRF on POST returns 403 INVALID_CSRF
      const noCsrf = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_TVS_SCAN_PATH,
        remoteAddress: "127.0.0.1",
        body: {},
      });
      assert.equal(noCsrf.status, 403);
      assert.equal(noCsrf.json.errorCode, "INVALID_CSRF");

      const badCsrf = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_TVS_SCAN_PATH,
        remoteAddress: "127.0.0.1",
        headers: { [ADMIN_CSRF_HEADER]: "wrong-token" },
        body: {},
      });
      assert.equal(badCsrf.status, 403);
      assert.equal(badCsrf.json.errorCode, "INVALID_CSRF");

      // 4. DNS rebinding Host or cross-origin Origin rejected with 403
      const badHost = await invokeHttp(bridge.server, {
        method: "GET",
        url: ADMIN_STATUS_PATH,
        remoteAddress: "127.0.0.1",
        headers: { host: "evil.example.com:47991" },
      });
      assert.equal(badHost.status, 403);

      const badOrigin = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_TVS_SCAN_PATH,
        remoteAddress: "127.0.0.1",
        headers: {
          [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken,
          origin: "http://evil.example.com",
        },
        body: {},
      });
      assert.equal(badOrigin.status, 403);

      // 5. Valid CSRF + loopback succeeds
      const scanOk = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_TVS_SCAN_PATH,
        remoteAddress: "127.0.0.1",
        headers: {
          [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken,
          origin: "http://127.0.0.1:47991",
        },
        body: {},
      });
      assert.equal(scanOk.status, 200);
      assert.equal(scanOk.json.ok, true);

      // 6. RFC1918 LAN IP (192.168.1.50) and Tailscale IP (100.80.1.5) MUST get 403 on all admin routes
      // (even if they spoof X-Forwarded-For: 127.0.0.1!), while /vibepollo-bridge/ping returns 200 OK
      for (const nonLoopbackIp of ["192.168.1.50", "::ffff:192.168.1.50", "100.80.1.5"]) {
        const lanDash = await invokeHttp(bridge.server, {
          method: "GET",
          url: ADMIN_DASHBOARD_PATH,
          remoteAddress: nonLoopbackIp,
          headers: { "x-forwarded-for": "127.0.0.1" },
        });
        assert.equal(lanDash.status, 403);
        assert.equal(lanDash.json.errorCode, "FORBIDDEN_ADMIN");

        const lanRootBrowser = await invokeHttp(bridge.server, {
          method: "GET",
          url: "/",
          remoteAddress: nonLoopbackIp,
          headers: { accept: "text/html", "x-forwarded-for": "127.0.0.1" },
        });
        assert.equal(lanRootBrowser.status, 403);

        const lanStatus = await invokeHttp(bridge.server, {
          method: "GET",
          url: ADMIN_STATUS_PATH,
          remoteAddress: nonLoopbackIp,
          headers: { "x-forwarded-for": "127.0.0.1" },
        });
        assert.equal(lanStatus.status, 403);

        const lanDeploy = await invokeHttp(bridge.server, {
          method: "POST",
          url: ADMIN_DEPLOY_PATH,
          remoteAddress: nonLoopbackIp,
          headers: {
            [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken,
            "x-forwarded-for": "127.0.0.1",
          },
          body: { tvIp: "10.0.0.55" },
        });
        assert.equal(lanDeploy.status, 403);

        const lanPing = await invokeHttp(bridge.server, {
          method: "GET",
          url: BRIDGE_PING_PATH,
          remoteAddress: nonLoopbackIp,
          headers: { host: "10.0.0.40:47991" },
        });
        assert.equal(lanPing.status, 200);
        assert.equal(lanPing.json.bridge, "ok");
      }
    } finally {
      http.request = origRequest;
      bridge.server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// 2. PKCS#10 CSR Generation & Multi-TV DUID Certificate Lifecycle Tests
// ---------------------------------------------------------------------------

describe("@voidlink/bridge PKCS#10 CSR & Multi-TV Samsung Certificate Store", () => {
  it("builds cryptographically verifiable RSA-2048 PKCS#10 CSRs with embedded Samsung DUIDs", () => {
    const { csrPem } = buildPkcs10CsrPem({
      commonName: "Tizen VD Public Distributor",
      organization: "VoidLink",
      duids: ["TVDUID0000001", "TVDUID0000002"],
    });
    assert.ok(csrPem.includes("-----BEGIN CERTIFICATE REQUEST-----"));
    const verified = verifyPkcs10CsrPem(csrPem);
    assert.equal(verified.valid, true);
    assert.deepEqual(verified.duids, ["TVDUID0000001", "TVDUID0000002"]);
  });

  it("preserves Author keypair across multi-TV Distributor DUID updates and supports 0-login cache hits", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "voidlink-certstore-"));
    const store = createCertStore({ storeDir: tmpDir });
    const issuedRoles = [];

    const mockSamsungHttps = (reqOpts, cb) => {
      const chunks = [];
      const req = new EventEmitter();
      req.write = (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      req.destroy = () => {};
      req.end = () => {
        const bodyStr = Buffer.concat(chunks).toString("utf8");
        const csrMatch = bodyStr.match(
          /-----BEGIN CERTIFICATE REQUEST-----[\s\S]*?-----END CERTIFICATE REQUEST-----/
        );
        assert.ok(csrMatch, "Expected PKCS#10 CSR in Samsung VD request");
        const csrVerified = verifyPkcs10CsrPem(csrMatch[0]);
        assert.equal(csrVerified.valid, true, "Submitted CSR must verify cryptographically");

        const isAuthor = reqOpts.path.includes("/authors");
        issuedRoles.push(isAuthor ? "author" : "distributor");
        const certPem = signTestCertFromCsrPem(
          csrMatch[0],
          isAuthor ? "VoidLink Author" : "VoidLink Distributor"
        );

        queueMicrotask(() => {
          const res = new PassThrough();
          res.statusCode = 200;
          cb(res);
          res.end(certPem);
        });
      };
      return req;
    };

    try {
      // 1. Initial Samsung OAuth issuance for TV #1 mints Author + Distributor
      const st1 = await store.issueWithSamsungOAuth({
        accessToken: "samsung_oauth_secret_1",
        userId: "user_123",
        duids: ["TVDUID_LIVING_01"],
        httpsRequest: mockSamsungHttps,
      });
      assert.equal(st1.ready, true);
      assert.deepEqual(st1.knownDuids, ["TVDUID_LIVING_01"]);
      assert.deepEqual(issuedRoles, ["author", "distributor"]);

      const originalAuthorKey = fs.readFileSync(path.join(tmpDir, "author.key.pem"), "utf8");
      const originalAuthorCert = fs.readFileSync(path.join(tmpDir, "author.cert.pem"), "utf8");

      // 2. Covered TV #1 gets credentials immediately (0 logins!)
      const hit1 = store.getCredentialsForDuid("TVDUID_LIVING_01");
      assert.equal(hit1.ok, true);
      assert.equal(hit1.status, "ready");

      // 3. New 2nd TV triggers needs_distributor_duid_update with merged DUID list
      const miss2 = store.getCredentialsForDuid("TVDUID_BEDROOM_02");
      assert.equal(miss2.ok, false);
      assert.equal(miss2.status, "needs_distributor_duid_update");
      assert.equal(miss2.missingDuid, "TVDUID_BEDROOM_02");
      assert.deepEqual(miss2.nextDuids, ["TVDUID_LIVING_01", "TVDUID_BEDROOM_02"]);

      // 4. Re-issuing Distributor for 2nd TV MUST keep Author cert/key completely untouched!
      const st2 = await store.issueWithSamsungOAuth({
        accessToken: "samsung_oauth_secret_2",
        userId: "user_123",
        duids: ["TVDUID_BEDROOM_02"],
        httpsRequest: mockSamsungHttps,
      });
      assert.deepEqual(st2.knownDuids, ["TVDUID_LIVING_01", "TVDUID_BEDROOM_02"]);
      assert.deepEqual(issuedRoles, ["author", "distributor", "distributor"]);
      assert.equal(fs.readFileSync(path.join(tmpDir, "author.key.pem"), "utf8"), originalAuthorKey);
      assert.equal(fs.readFileSync(path.join(tmpDir, "author.cert.pem"), "utf8"), originalAuthorCert);

      // Both TVs now deploy with 0 logins
      assert.equal(store.getCredentialsForDuid("TVDUID_LIVING_01").ok, true);
      assert.equal(store.getCredentialsForDuid("TVDUID_BEDROOM_02").ok, true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports Windows PowerShell 5.1 (.NET Framework 4.x) .p12 RSA parameter export to PKCS#8 PEM & leaf-first cert sorting", () => {
    const psScript = buildWin32Pkcs12ExtractScript();
    // Must stay 100% pure ASCII for Windows PowerShell 5.1 ANSI parser compatibility
    assert.equal(/[^\x09\x0a\x0d\x20-\x7e]/.test(psScript), false, "PowerShell script must be pure ASCII");
    assert.equal(psScript.includes("EphemeralKeySet"), false, "Must drop EphemeralKeySet for CSP export compatibility");
    assert.ok(psScript.includes("ExportParameters($true)"), "Must fall back to ExportParameters($true) on .NET 4.x");
    assert.ok(psScript.includes("$c.Reset()"), "Must reset X509Certificate2 objects in finally block");
    assert.ok(psScript.includes("$leafCerts") && psScript.includes("$caCerts"), "Must sort leaf certs ahead of CA certs");

    // Cryptographic round-trip of .NET RSAParameters -> ASN.1 DER PKCS#8 PRIVATE KEY PEM
    const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const leaf = generateTestSelfSignedCertForKey("WinPS51 Leaf", pair);
    const ca = generateTestSelfSignedCertForKey("WinPS51 CA");
    const jwk = pair.privateKey.export({ format: "jwk" });
    const b64UrlToStd = (v) => Buffer.from(v, "base64url").toString("base64");

    const rsaParams = {
      modulus: b64UrlToStd(jwk.n),
      exponent: b64UrlToStd(jwk.e),
      d: b64UrlToStd(jwk.d),
      p: b64UrlToStd(jwk.p),
      q: b64UrlToStd(jwk.q),
      dp: b64UrlToStd(jwk.dp),
      dq: b64UrlToStd(jwk.dq),
      inverseQ: b64UrlToStd(jwk.qi),
    };

    const pkcs8Pem = encodeRsaParamsToPkcs8Pem(rsaParams);
    assert.ok(pkcs8Pem.startsWith("-----BEGIN PRIVATE KEY-----\n"));

    const parsed = parseWin32Pkcs12Output(
      JSON.stringify({
        key: "",
        rsaParams,
        certs: [leaf.certs, ca.certs],
      })
    );
    assert.equal(parsed.certs.length, 2);
    assert.equal(parsed.certs[0], leaf.certs);

    // Must validate cleanly against the leaf cert and sign/verify identically to the original keypair
    const validated = validatePemKeyCertPair(parsed.key, parsed.certs, "p12");
    assert.match(validated.summary.subject, /WinPS51 Leaf/);

    const payload = Buffer.from("voidlink-win-ps51-rsa-pkcs8-roundtrip", "utf8");
    const signer = crypto.createSign("RSA-SHA512");
    signer.update(payload);
    signer.end();
    const sig = signer.sign(parsed.key);

    const verifier = crypto.createVerify("RSA-SHA512");
    verifier.update(payload);
    verifier.end();
    assert.equal(verifier.verify(pair.publicKey, sig), true);
  });
});

// ---------------------------------------------------------------------------
// 3. End-to-End Mocked Admin Deploy Flow (SSE Progress + bootstrap-host.json)
// ---------------------------------------------------------------------------

describe("@voidlink/bridge end-to-end admin deploy SSE pipeline", () => {
  it("streams SSE progress, signs WGT with bootstrap-host.json, handles new DUID prompt, and never leaks secrets", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "voidlink-admin-e2e-"));
    const tokenFile = path.join(tmpDir, "bridge-token.json");
    const SECRET_TOKEN = "vb_super_secret_autopair_token_777";
    fs.writeFileSync(tokenFile, JSON.stringify({ token: SECRET_TOKEN }), "utf8");

    const wgtPath = makeSampleUnsignedWgtFile(tmpDir);
    const author = generateTestSelfSignedCertForKey("E2E Author");
    const distributor = generateTestSelfSignedCertForKey("E2E Distributor");

    let activeTvDuid = "TVDUID_E2E_01";
    const mockSdb = createMockSdbSocketFactory(activeTvDuid);

    const bridge = createBridgeServer({
      listenHost: "0.0.0.0",
      listenPort: 47991,
      upstreamTarget: "http://127.0.0.1:47990",
      hostName: "GAMING-PC",
      tokenFilePath: tokenFile,
      certStoreDir: path.join(tmpDir, "certs"),
      wgtPath,
      sdbSocketFactory: () => {
        const factory = createMockSdbSocketFactory(activeTvDuid);
        const sock = factory.socketFactory();
        // Forward received files into outer map
        sock.on("close", () => {
          for (const [k, v] of factory.receivedFiles.entries()) {
            mockSdb.receivedFiles.set(k, v);
          }
        });
        return sock;
      },
    });

    const logged = [];
    const origLog = console.log;
    const origErr = console.error;
    console.log = (...a) => logged.push(a.join(" "));
    console.error = (...a) => logged.push(a.join(" "));

    try {
      // 1. Check OAuth URL helper route works on loopback
      const oauthUrlRes = await invokeHttp(bridge.server, {
        method: "GET",
        url: ADMIN_CERTS_OAUTH_URL_PATH,
        remoteAddress: "127.0.0.1",
      });
      assert.equal(oauthUrlRes.status, 200);
      assert.ok(oauthUrlRes.json.url.includes("account.samsung.com"));

      // 2. Import Author & Distributor PEM certs covering TVDUID_E2E_01
      const importRes = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_CERTS_IMPORT_PATH,
        remoteAddress: "127.0.0.1",
        headers: { [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken },
        body: {
          mode: "pem",
          authorKeyPem: author.key,
          authorCertPem: author.certs,
          distributorKeyPem: distributor.key,
          distributorCertPem: distributor.certs,
          knownDuids: ["TVDUID_E2E_01"],
        },
      });
      assert.equal(importRes.status, 200);
      assert.equal(importRes.json.status.ready, true);

      // 3. Deploy to covered TVDUID_E2E_01 with autoPair: true
      const deployRes = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_DEPLOY_PATH,
        remoteAddress: "127.0.0.1",
        headers: { [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken },
        body: {
          tvIp: "10.0.0.55",
          lanIp: "10.0.0.40",
          autoPair: true,
        },
      });
      assert.equal(deployRes.status, 200);
      assert.match(String(deployRes.headers["Content-Type"]), /text\/event-stream/);

      // Parse SSE frames
      const sseEvents = deployRes.text
        .split("\n\n")
        .map((blk) => blk.split("\n").find((l) => l.startsWith("data:")))
        .filter(Boolean)
        .map((l) => JSON.parse(l.slice(5).trim()));

      const phases = sseEvents.map((e) => e.phase);
      assert.ok(phases.includes("connecting"));
      assert.ok(phases.includes("reading_duid"));
      assert.ok(phases.includes("signing_wgt"));
      assert.ok(phases.includes("uploading"));
      assert.ok(phases.includes("installing"));
      assert.equal(phases[phases.length - 1], "complete");

      // Secret MUST NOT appear in SSE stream or console logs!
      assert.equal(deployRes.text.includes(SECRET_TOKEN), false);
      assert.equal(deployRes.text.includes("PRIVATE KEY"), false);
      assert.equal(logged.join("\n").includes(SECRET_TOKEN), false);

      // Verify uploaded WGT on mock TV is cryptographically signed + has valid bootstrap-host.json
      const uploadedWgt = mockSdb.receivedFiles.get(
        "/home/owner/share/tmp/sdk_tools/tmp/VoidLinkTizen.wgt"
      );
      assert.ok(Buffer.isBuffer(uploadedWgt));
      const verified = verifyWgtSignatures(uploadedWgt);
      assert.equal(verified.valid, true, `WGT verify errors: ${verified.errors.join("; ")}`);
      assert.equal(verified.hasBootstrapHost, true);

      const entries = readZipEntries(uploadedWgt);
      const bs = JSON.parse(
        entries.find((e) => e.name === BOOTSTRAP_HOST_FILENAME).data.toString("utf8")
      );
      assert.equal(bs.baseUrl, "http://10.0.0.40:47991");
      assert.equal(bs.apiToken, SECRET_TOKEN);
      assert.equal(bs.backend, "vibepollo_native");

      // 4. Deploying to an uncovered 2nd TV streams NEEDS_DISTRIBUTOR_DUID_UPDATE
      activeTvDuid = "TVDUID_NEW_02";
      const secondTvRes = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_DEPLOY_PATH,
        remoteAddress: "127.0.0.1",
        headers: { [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken },
        body: {
          tvIp: "10.0.0.56",
          lanIp: "10.0.0.40",
          autoPair: false,
        },
      });
      const secondEvents = secondTvRes.text
        .split("\n\n")
        .map((blk) => blk.split("\n").find((l) => l.startsWith("data:")))
        .filter(Boolean)
        .map((l) => JSON.parse(l.slice(5).trim()));
      const duidErr = secondEvents.find((e) => e.errorCode === "NEEDS_DISTRIBUTOR_DUID_UPDATE");
      assert.ok(duidErr, "Expected NEEDS_DISTRIBUTOR_DUID_UPDATE SSE event for uncovered 2nd TV");
      assert.equal(duidErr.duid, "TVDUID_NEW_02");
      assert.deepEqual(duidErr.nextDuids, ["TVDUID_E2E_01", "TVDUID_NEW_02"]);
    } finally {
      console.log = origLog;
      console.error = origErr;
      bridge.server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Synchronous /deploy Error Handling & Auto-Pair Credential Hints (/admin UI)
// ---------------------------------------------------------------------------

/**
 * Minimal zero-dependency DOM harness to execute the real rendered `<script>`
 * from `renderAdminDashboardPage` inside `node:vm` and verify live TV card UI state.
 */
function createAdminUiHarness(fetchHandler) {
  const html = renderAdminDashboardPage({
    hostName: "GAMING-PC",
    listenPort: 47991,
    csrfToken: "test-csrf-token",
  });
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "Expected inline <script> inside rendered admin dashboard HTML");

  const byId = new Map();
  let focusedEl = null;

  function makeClassList(el) {
    const getSet = () =>
      new Set(
        String(el.className || "")
          .split(/\s+/)
          .filter(Boolean)
      );
    const saveSet = (set) => {
      el.className = Array.from(set).join(" ");
    };
    return {
      add(...cls) {
        const s = getSet();
        cls.forEach((c) => s.add(c));
        saveSet(s);
      },
      remove(...cls) {
        const s = getSet();
        cls.forEach((c) => s.delete(c));
        saveSet(s);
      },
      toggle(c, force) {
        const s = getSet();
        if (force === true || (force === undefined && !s.has(c))) s.add(c);
        else s.delete(c);
        saveSet(s);
      },
      contains(c) {
        return getSet().has(c);
      },
    };
  }

  function makeElement(tagName, id = "") {
    const listeners = new Map();
    const el = {
      tagName: String(tagName || "div").toUpperCase(),
      id,
      className: "",
      textContent: "",
      value: "",
      checked: false,
      disabled: false,
      style: {},
      options: [],
      children: [],
      files: [],
      _attrs: {},
      _innerHtml: "",
      focusCount: 0,
      scrolledIntoView: false,
      getAttribute(name) {
        return this._attrs[name] || null;
      },
      setAttribute(name, val) {
        this._attrs[name] = String(val);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(type, ev = {}) {
        const list = listeners.get(type) || [];
        for (const fn of list) fn(ev);
      },
      click() {
        this.dispatchEvent("click", { target: this });
      },
      focus() {
        this.focusCount += 1;
        focusedEl = this;
      },
      scrollIntoView() {
        this.scrolledIntoView = true;
      },
      appendChild(child) {
        this.children.push(child);
        if (child.tagName === "OPTION") this.options.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      querySelector(sel) {
        if (sel === "span:last-child") {
          if (!this._lastSpan) this._lastSpan = makeElement("span");
          return this._lastSpan;
        }
        return null;
      },
      get innerHTML() {
        return this._innerHtml;
      },
      set innerHTML(val) {
        this._innerHtml = String(val || "");
        this.children = [];
        this.options = [];
        // Register elements created via TV card innerHTML so getElementById finds them
        const tagRe = /<(div|button|input)\b([^>]*)>/gi;
        let m;
        while ((m = tagRe.exec(this._innerHtml)) !== null) {
          const tag = m[1];
          const attrs = m[2];
          const idMatch = attrs.match(/\bid="([^"]+)"/);
          if (!idMatch) continue;
          const child = makeElement(tag, idMatch[1]);
          const clsMatch = attrs.match(/\bclass="([^"]+)"/);
          if (clsMatch) child.className = clsMatch[1];
          if (/\bchecked\b/.test(attrs)) child.checked = true;
          if (/\bdisabled\b/.test(attrs)) child.disabled = true;
          byId.set(child.id, child);
        }
      },
    };
    el.classList = makeClassList(el);
    if (id) byId.set(id, el);
    return el;
  }

  // Register static element IDs present in rendered HTML
  const staticIdRe = /<(div|span|button|input|select|textarea)\b[^>]*\bid="([^"]+)"[^>]*>/gi;
  let idMatch;
  while ((idMatch = staticIdRe.exec(html)) !== null) {
    const el = makeElement(idMatch[1], idMatch[2]);
    const clsMatch = idMatch[0].match(/\bclass="([^"]+)"/);
    if (clsMatch) el.className = clsMatch[1];
  }

  const document = {
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return makeElement(tag);
    },
    querySelectorAll() {
      return [];
    },
  };

  const sandbox = {
    document,
    window: { open() {} },
    fetch: fetchHandler,
    TextDecoder,
    console,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Error,
    JSON,
    Math,
    Promise,
    RegExp,
    setTimeout,
    clearTimeout,
  };

  vm.runInNewContext(scriptMatch[1], sandbox);

  return {
    byId,
    getFocused: () => focusedEl,
    flush: async () => {
      for (let i = 0; i < 8; i += 1) {
        await new Promise((r) => setImmediate(r));
      }
    },
  };
}

function makeStreamResponse(status, contentType, bodyText) {
  const bytes = Buffer.from(bodyText, "utf8");
  let read = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return String(name).toLowerCase() === "content-type" ? contentType : null;
      },
    },
    text: async () => bodyText,
    json: async () => JSON.parse(bodyText),
    body: {
      getReader() {
        return {
          async read() {
            if (read) return { done: true, value: undefined };
            read = true;
            return { done: false, value: new Uint8Array(bytes) };
          },
        };
      },
    },
  };
}

describe("@voidlink/bridge /admin synchronous /deploy error handling & Auto-Pair UX", () => {
  it("returns HTTP 400 JSON with AUTO_PAIR_CREDENTIALS_REQUIRED when Auto-Pair has no saved token or credentials", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "voidlink-autopair-400-"));
    const wgtPath = makeSampleUnsignedWgtFile(tmpDir);
    const bridge = createBridgeServer({
      listenHost: "0.0.0.0",
      listenPort: 47991,
      upstreamTarget: "http://127.0.0.1:47990",
      hostName: "GAMING-PC",
      tokenFilePath: path.join(tmpDir, "missing-bridge-token.json"),
      certStoreDir: path.join(tmpDir, "certs"),
      wgtPath,
    });

    try {
      const res = await invokeHttp(bridge.server, {
        method: "POST",
        url: ADMIN_DEPLOY_PATH,
        remoteAddress: "127.0.0.1",
        headers: { [ADMIN_CSRF_HEADER]: bridge.adminCsrfToken },
        body: {
          tvIp: "10.0.0.55",
          lanIp: "10.0.0.40",
          autoPair: true,
        },
      });
      assert.equal(res.status, 400);
      assert.equal(res.json.ok, false);
      assert.equal(res.json.errorCode, "AUTO_PAIR_CREDENTIALS_REQUIRED");
      assert.match(res.json.error, /Auto-Pair requires a saved host token/i);
    } finally {
      bridge.server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("surfaces synchronous /deploy 4xx/5xx/JSON/network failures, re-enables button, hides progress bar, and highlights Vibepollo Username for missing Auto-Pair creds", async () => {
    const sampleTv = {
      ip: "10.0.0.55",
      friendlyName: "Living Room QLED",
      modelName: "QN65QN90B",
      tizenVersion: "Tizen 7.0",
      developerMode: "on",
      sdbPortOpen: true,
    };

    let statusHasSavedToken = false;
    let nextDeployResponse = null;
    let deployCalls = 0;

    const harness = createAdminUiHarness(async (url) => {
      if (url === ADMIN_STATUS_PATH) {
        return makeStreamResponse(
          200,
          "application/json",
          JSON.stringify({
            ok: true,
            vibepollo: { reachable: true, port: 47990 },
            wgt: { available: true, version: "1.0.0", byteLength: 512000 },
            certificates: { ready: true, hasAuthor: true, knownDuids: ["DUID1"] },
            hasSavedHostToken: statusHasSavedToken,
            hostLanIps: [{ address: "10.0.0.40", name: "Ethernet" }],
          })
        );
      }
      if (url === ADMIN_TVS_SCAN_PATH) {
        return makeStreamResponse(
          200,
          "application/json",
          JSON.stringify({ ok: true, tvs: [sampleTv] })
        );
      }
      if (url === ADMIN_DEPLOY_PATH) {
        deployCalls += 1;
        if (typeof nextDeployResponse === "function") {
          return nextDeployResponse();
        }
        return nextDeployResponse;
      }
      return makeStreamResponse(404, "application/json", JSON.stringify({ ok: false, error: "Not found" }));
    });

    // Wait for initial refreshStatus() then scan TVs to render TV card
    await harness.flush();
    harness.byId.get("scan-tvs-btn").click();
    await harness.flush();

    const safeId = "10_0_0_55";
    const deployBtn = harness.byId.get("deploy-btn-" + safeId);
    const progBox = harness.byId.get("prog-" + safeId);
    const progTrack = harness.byId.get("prog-track-" + safeId);
    const progBar = harness.byId.get("prog-bar-" + safeId);
    const progMsg = harness.byId.get("prog-msg-" + safeId);
    const vpUser = harness.byId.get("vp-user");
    const vpPass = harness.byId.get("vp-pass");
    const vpToken = harness.byId.get("vp-token");
    const credsBox = harness.byId.get("autopair-creds-box");

    // 1. Proactive Auto-Pair check: Auto-Pair checked, no saved token, all credential inputs blank
    deployBtn.click();
    await harness.flush();
    assert.equal(deployCalls, 0, "Should guide user immediately without freezing on blank Auto-Pair creds");
    assert.equal(deployBtn.disabled, false);
    assert.equal(progBox.classList.contains("hidden"), false);
    assert.equal(progBox.classList.contains("is-error"), true);
    assert.equal(progTrack.classList.contains("hidden"), true);
    assert.match(progMsg.textContent, /Auto-Pair requires/i);
    assert.equal(vpUser.classList.contains("field-highlight"), true);
    assert.equal(credsBox.classList.contains("creds-box-highlight"), true);
    assert.equal(harness.getFocused(), vpUser);

    // Typing clears the highlight
    vpUser.dispatchEvent("input");
    assert.equal(vpUser.classList.contains("field-highlight"), false);
    assert.equal(credsBox.classList.contains("creds-box-highlight"), false);

    // 2. Synchronous HTTP 400 JSON error WITH ReadableStream res.body.getReader() (reproduces exact freeze bug)
    statusHasSavedToken = true;
    harness.byId.get("refresh-status-btn").click();
    await harness.flush();

    const deployBtn2 = harness.byId.get("deploy-btn-" + safeId);
    const progBox2 = harness.byId.get("prog-" + safeId);
    const progTrack2 = harness.byId.get("prog-track-" + safeId);
    const progMsg2 = harness.byId.get("prog-msg-" + safeId);

    const autoPairErr =
      "Auto-Pair requires a saved host token (bridge-token.json), Vibepollo admin credentials, or a scoped API token.";
    nextDeployResponse = makeStreamResponse(
      400,
      "application/json; charset=utf-8",
      JSON.stringify({ ok: false, errorCode: "AUTO_PAIR_CREDENTIALS_REQUIRED", error: autoPairErr })
    );
    deployBtn2.click();
    await harness.flush();

    assert.equal(deployCalls, 1);
    assert.equal(deployBtn2.disabled, false, "Button MUST be re-enabled on HTTP 400 JSON error");
    assert.equal(progBox2.classList.contains("is-error"), true);
    assert.equal(progTrack2.classList.contains("hidden"), true, "Progress track MUST be hidden on error");
    assert.equal(progMsg2.textContent, autoPairErr);
    assert.equal(vpUser.classList.contains("field-highlight"), true, "Vibepollo Username MUST be highlighted");
    assert.equal(credsBox.classList.contains("hidden"), false, "Auto-Pair creds box MUST be shown");
    assert.equal(harness.getFocused(), vpUser);

    // 3. Synchronous HTTP 500 JSON error with ReadableStream body
    nextDeployResponse = makeStreamResponse(
      500,
      "application/json",
      JSON.stringify({ ok: false, error: "TV deployment failed." })
    );
    deployBtn2.click();
    await harness.flush();
    assert.equal(deployBtn2.disabled, false);
    assert.equal(progBox2.classList.contains("is-error"), true);
    assert.equal(progTrack2.classList.contains("hidden"), true);
    assert.equal(progMsg2.textContent, "TV deployment failed.");

    // 4. Synchronous HTTP 200 JSON `{ ok: false }` with empty error falls back to "Deploy failed"
    nextDeployResponse = makeStreamResponse(200, "application/json", JSON.stringify({ ok: false }));
    deployBtn2.click();
    await harness.flush();
    assert.equal(deployBtn2.disabled, false);
    assert.equal(progBox2.classList.contains("is-error"), true);
    assert.equal(progTrack2.classList.contains("hidden"), true);
    assert.equal(progMsg2.textContent, "Deploy failed");

    // 5. Network rejection (`fetch` throws)
    nextDeployResponse = () => Promise.reject(new TypeError("Failed to fetch"));
    deployBtn2.click();
    await harness.flush();
    assert.equal(deployBtn2.disabled, false);
    assert.equal(progBox2.classList.contains("is-error"), true);
    assert.equal(progTrack2.classList.contains("hidden"), true);
    assert.equal(progMsg2.textContent, "Failed to fetch");

    // 6. Valid SSE stream (`200 text/event-stream`) still progresses and completes cleanly
    nextDeployResponse = makeStreamResponse(
      200,
      "text/event-stream; charset=utf-8",
      'event: progress\ndata: {"phase":"uploading","percent":60,"message":"Uploading (60%)…"}\n\n' +
        'event: progress\ndata: {"phase":"complete","percent":100,"message":"VoidLink installed on Samsung TV!"}\n\n'
    );
    vpUser.value = "";
    vpPass.value = "";
    vpToken.value = "";
    deployBtn2.click();
    await harness.flush();
    // Note: refreshStatus() re-renders cards on complete, so check the card elements captured before re-render
    assert.equal(deployBtn2.disabled, false);
    assert.equal(progBox2.classList.contains("is-error"), false);
    assert.equal(progTrack2.classList.contains("hidden"), false);
    assert.equal(progMsg2.textContent, "VoidLink installed on Samsung TV!");
    assert.equal(harness.byId.get("prog-bar-" + safeId) !== progBar, true);
  });
});
