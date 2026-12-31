import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import {
  AUTHOR_SIGNATURE_FILENAME,
  BOOTSTRAP_HOST_FILENAME,
  DISTRIBUTOR_SIGNATURE_FILENAME,
  SDB_CMD_CLSE,
  SDB_CMD_CNXN,
  SDB_CMD_OKAY,
  SDB_CMD_OPEN,
  SDB_CMD_WRTE,
  SDB_PROTOCOL_VERSION,
  createSdbClient,
  deployWgtToSamsungTv,
  discoverSamsungTvs,
  encodeSdbPacket,
  extractPkcs12Credentials,
  parseTizenInstallOutput,
  probeSamsungTv,
  probeSamsungTvHttp,
  readZipEntries,
  registerPkcs12Adapter,
  signWgtBuffer,
  tryDecodeSdbPacket,
  verifyWgtSignatures,
  writeZipEntries,
} from "../deployer/index.mjs";

// ---------------------------------------------------------------------------
// Minimal Pure-Node Self-Signed X.509 v3 Certificate Generator (Test-Only)
// Avoids committing real .p12 files or requiring external `openssl` binary.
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
  while (buf.length > 1 && buf[0] === 0 && (buf[1] & 0x80) === 0) {
    buf = buf.subarray(1);
  }
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf]);
  }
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
  const yy = pad(date.getUTCFullYear() % 100);
  const s =
    yy +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    "Z";
  return derTag(0x17, Buffer.from(s, "ascii"));
}

function generateTestSelfSignedRsaCert(commonName) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  // sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const sigAlg = derSeq(derOid("1.2.840.113549.1.1.11"), derTag(0x05, Buffer.alloc(0)));
  const name = derSeq(
    derSet(derSeq(derOid("2.5.4.3"), derUtf8(commonName)))
  );
  const now = new Date();
  const later = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
  const validity = derSeq(derUtcTime(now), derUtcTime(later));
  const serial = derInt(crypto.randomBytes(8));
  const version = derTag(0xa0, derInt(2)); // v3

  const tbsCert = derSeq(version, serial, sigAlg, name, validity, name, spkiDer);
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(tbsCert);
  signer.end();
  const sigBytes = signer.sign(privateKey);

  const fullDer = derSeq(tbsCert, sigAlg, derBitString(sigBytes));
  const certB64 = fullDer.toString("base64");
  const certPem =
    "-----BEGIN CERTIFICATE-----\n" +
    certB64.match(/.{1,64}/g).join("\n") +
    "\n-----END CERTIFICATE-----\n";

  return { key: keyPem, certs: certPem };
}

function makeSampleUnsignedWgt(extraEntries = []) {
  const configXml = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<widget id="http://voidlink-tizen.local/VoidLinkTizen" version="1.0.0" xmlns="http://www.w3.org/ns/widgets" xmlns:tizen="http://tizen.org/ns/widgets">' +
      '<content src="index.html"/><icon src="icon.png"/><name>VoidLink</name>' +
      '<tizen:application id="VdLnkTz001.VoidLinkTizen" package="VdLnkTz001" required_version="6.5"/>' +
      "</widget>\n",
    "utf8"
  );
  const indexHtml = Buffer.from("<!doctype html><html><body>VoidLink</body></html>\n", "utf8");
  const iconPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const appJs = Buffer.from("console.log('VoidLink');\n".repeat(400), "utf8");

  return writeZipEntries([
    { name: "config.xml", data: configXml },
    { name: "index.html", data: indexHtml },
    { name: "icon.png", data: iconPng },
    { name: "assets/app.js", data: appJs },
    ...extraEntries,
  ]);
}

// ---------------------------------------------------------------------------
// 1. Pure-Node ZIP Injector & W3C XML-DSig Signer Tests
// ---------------------------------------------------------------------------

describe("@voidlink/bridge WGT ZIP injector & W3C XML-DSig signer", () => {
  it("strips stale signatures, injects bootstrap-host.json, and generates verifiable author-signature.xml + signature1.xml", async () => {
    const author = generateTestSelfSignedRsaCert("VoidLink Test Author");
    const distributor = generateTestSelfSignedRsaCert("VoidLink Test Distributor");

    // Include stale signature XMLs to verify they are cleanly stripped before re-signing
    const unsignedWgt = makeSampleUnsignedWgt([
      { name: "author-signature.xml", data: Buffer.from("<stale/>", "utf8") },
      { name: "signature1.xml", data: Buffer.from("<stale/>", "utf8") },
    ]);

    const { signedWgt, entryNames, injectedBootstrap } = await signWgtBuffer(unsignedWgt, {
      author,
      distributor,
      bootstrapHost: {
        version: 1,
        id: "bootstrap-pc-1",
        name: "Living Room PC",
        backend: "vibepollo_native",
        baseUrl: "http://10.0.0.40:47991/",
        apiToken: "tok_test_prepair_secret",
      },
    });

    assert.equal(injectedBootstrap, true);
    assert.ok(entryNames.includes("config.xml"));
    assert.ok(entryNames.includes("index.html"));
    assert.ok(entryNames.includes("icon.png"));
    assert.ok(entryNames.includes("assets/app.js"));
    assert.ok(entryNames.includes(BOOTSTRAP_HOST_FILENAME));
    assert.ok(entryNames.includes(AUTHOR_SIGNATURE_FILENAME));
    assert.ok(entryNames.includes(DISTRIBUTOR_SIGNATURE_FILENAME));
    // Verify no nested folder prefix for root files
    assert.equal(entryNames.some((n) => n.endsWith("/config.xml")), false);

    // Cryptographically verify both author & distributor XML-DSig signatures and all SHA-256 digests
    const verification = verifyWgtSignatures(signedWgt);
    assert.equal(verification.valid, true, `Unexpected errors: ${verification.errors.join("; ")}`);
    assert.equal(verification.authorVerified, true);
    assert.equal(verification.distributorVerified, true);
    assert.equal(verification.hasBootstrapHost, true);

    // Verify bootstrap-host.json content normalized and signature XMLs match Samsung Tizen format
    const entries = readZipEntries(signedWgt);
    const byName = new Map(entries.map((e) => [e.name, e.data]));
    const bootstrapJson = JSON.parse(byName.get(BOOTSTRAP_HOST_FILENAME).toString("utf8"));
    assert.equal(bootstrapJson.baseUrl, "http://10.0.0.40:47991");
    assert.equal(bootstrapJson.apiToken, "tok_test_prepair_secret");
    assert.equal(bootstrapJson.backend, "vibepollo_native");

    const authorXml = byName.get(AUTHOR_SIGNATURE_FILENAME).toString("utf8");
    const sig1Xml = byName.get(DISTRIBUTOR_SIGNATURE_FILENAME).toString("utf8");

    // 1. No <?xml ...?> prolog; starts directly with <Signature xmlns="..." Id="...">
    assert.equal(authorXml.startsWith('<?xml'), false);
    assert.ok(
      authorXml.startsWith('<Signature xmlns="http://www.w3.org/2000/09/xmldsig#" Id="AuthorSignature">\n')
    );
    assert.ok(
      sig1Xml.startsWith('<Signature xmlns="http://www.w3.org/2000/09/xmldsig#" Id="DistributorSignature">\n')
    );

    // 2. Exclusive C14N on CanonicalizationMethod, RSA-SHA512, SHA-512 digests, C14N11 only on #prop
    assert.ok(authorXml.includes('<CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#"></CanonicalizationMethod>'));
    assert.ok(authorXml.includes('<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha512"></SignatureMethod>'));
    assert.ok(authorXml.includes('<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha512"></DigestMethod>'));
    assert.equal(authorXml.includes("xmlenc#sha256"), false);
    assert.equal(authorXml.includes("xmldsig-more#rsa-sha256"), false);
    const c14n11Matches = authorXml.match(/http:\/\/www\.w3\.org\/2006\/12\/xml-c14n11/g) || [];
    assert.equal(c14n11Matches.length, 1, "C14N 1.1 should appear ONLY on the #prop Transform");

    // 3. Percent-encoded `/` -> `%2F` on relative POSIX paths
    assert.ok(authorXml.includes('URI="assets%2Fapp.js"'));
    assert.equal(authorXml.includes('URI="assets/app.js"'), false);

    // 4. 76-char wrapped Base64 on DigestValue (inline), SignatureValue (\n...\n), X509Certificate (\n...\n)
    const firstDigestMatch = authorXml.match(/<DigestValue>([\s\S]*?)<\/DigestValue>/);
    assert.ok(firstDigestMatch);
    assert.equal(firstDigestMatch[1].startsWith("\n"), false);
    assert.equal(firstDigestMatch[1].endsWith("\n"), false);
    const digestLines = firstDigestMatch[1].split("\n");
    assert.equal(digestLines.length, 2, "SHA-512 Base64 (88 chars) should wrap into 76 + 12 chars");
    assert.equal(digestLines[0].length, 76);

    const sigValMatch = authorXml.match(/<SignatureValue>\n([\s\S]*?)\n<\/SignatureValue>/);
    assert.ok(sigValMatch, "SignatureValue must have leading and trailing newlines");
    assert.ok(sigValMatch[1].split("\n").every((line) => line.length <= 76));

    const certBlockMatch = authorXml.match(
      /<KeyInfo>\n<X509Data>\n<X509Certificate>\n([\s\S]*?)\n<\/X509Certificate>\n<\/X509Data>\n<\/KeyInfo>/
    );
    assert.ok(certBlockMatch, "X509Certificate must have leading/trailing newlines inside KeyInfo/X509Data");
    assert.ok(certBlockMatch[1].split("\n").every((line) => line.length <= 76));

    // 5. <Object Id="prop"> with hoisted xmlns:dsp on <SignatureProperties> & empty <dsp:Identifier></dsp:Identifier>
    assert.ok(
      authorXml.includes(
        '<Object Id="prop"><SignatureProperties xmlns:dsp="http://www.w3.org/2009/xmldsig-properties">' +
          '<SignatureProperty Id="profile" Target="#AuthorSignature"><dsp:Profile URI="http://www.w3.org/ns/widgets-digsig#profile"></dsp:Profile></SignatureProperty>' +
          '<SignatureProperty Id="role" Target="#AuthorSignature"><dsp:Role URI="http://www.w3.org/ns/widgets-digsig#role-author"></dsp:Role></SignatureProperty>' +
          '<SignatureProperty Id="identifier" Target="#AuthorSignature"><dsp:Identifier></dsp:Identifier></SignatureProperty>' +
          "</SignatureProperties></Object>"
      )
    );

    assert.ok(sig1Xml.includes('URI="author-signature.xml"'));
    assert.ok(sig1Xml.includes('URI="bootstrap-host.json"'));
    assert.ok(sig1Xml.includes("http://www.w3.org/ns/widgets-digsig#role-distributor"));

    // Tampering with any entry invalidates verification
    const tamperedEntries = entries.map((e) =>
      e.name === "index.html" ? { name: e.name, data: Buffer.from("TAMPERED") } : e
    );
    const tamperedVerify = verifyWgtSignatures(writeZipEntries(tamperedEntries));
    assert.equal(tamperedVerify.valid, false);
    assert.equal(tamperedVerify.authorVerified, false);
  });

  it("supports pluggable PKCS#12 extraction adapter interface", async () => {
    const author = generateTestSelfSignedRsaCert("P12 Adapter Author");
    registerPkcs12Adapter(null);
    await assert.rejects(
      () => extractPkcs12Credentials(Buffer.from("fake-p12"), "pw"),
      (err) => err.code === "PKCS12_EXTRACTOR_UNAVAILABLE"
    );

    const extracted = await extractPkcs12Credentials(Buffer.from("fake-p12"), "pw", {
      extract: async (_buf, pw) => {
        assert.equal(pw, "pw");
        return author;
      },
    });
    assert.equal(extracted.certs, author.certs);
  });
});

// ---------------------------------------------------------------------------
// 2. Samsung TV LAN Discovery Tests
// ---------------------------------------------------------------------------

function makeMockHttpRequest(getDevicePayload) {
  return (opts, cb) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = () => {
      queueMicrotask(() => {
        const device = getDevicePayload(opts.host, opts.path);
        const res = new PassThrough();
        res.statusCode = device ? 200 : 404;
        cb(res);
        if (device) {
          res.end(
            JSON.stringify({
              type: "Samsung SmartTV",
              name: device.name,
              version: device.version,
              device,
            })
          );
        } else {
          res.end();
        }
      });
    };
    return req;
  };
}

function makeMockPortProbeFactory(isOpenFn) {
  return ({ host, port }) => {
    const sock = new EventEmitter();
    sock.setTimeout = () => {};
    sock.destroy = () => {};
    queueMicrotask(() => {
      if (isOpenFn(host, port)) {
        sock.emit("connect");
      } else {
        sock.emit("error", new Error("ECONNREFUSED"));
      }
    });
    return sock;
  };
}

describe("@voidlink/bridge Samsung TV LAN Discovery", () => {
  it("parses :8001/api/v2/ metadata, probes SDB :26101, computes diagnostics, and rejects public IPs", async () => {
    assert.equal(await probeSamsungTvHttp("8.8.8.8"), null);

    let mockDevice = {
      modelName: "QN65QN90BAFXZA",
      name: "[TV] Living Room Neo QLED",
      OS: "Tizen",
      version: "6.5",
      DeveloperMode: "1",
      DeveloperIP: "10.0.0.40",
    };
    let sdbOpen = true;

    const httpRequest = makeMockHttpRequest((host, urlPath) =>
      host === "10.0.0.55" && urlPath === "/api/v2/" ? mockDevice : null
    );
    const socketFactory = makeMockPortProbeFactory((host) => host === "10.0.0.55" && sdbOpen);

    // 1. Ready TV (Dev Mode ON, IP matches, SDB open)
    const readyTv = await probeSamsungTv("10.0.0.55", {
      httpRequest,
      socketFactory,
      hostLanIps: ["10.0.0.40"],
    });
    assert.ok(readyTv);
    assert.equal(readyTv.modelName, "QN65QN90BAFXZA");
    assert.equal(readyTv.friendlyName, "[TV] Living Room Neo QLED");
    assert.equal(readyTv.tizenVersion, "Tizen (6.5)");
    assert.equal(readyTv.developerMode, "on");
    assert.equal(readyTv.developerIp, "10.0.0.40");
    assert.equal(readyTv.sdbPortOpen, true);
    assert.equal(readyTv.diagnostic, undefined);

    // 2. DeveloperIP mismatch
    mockDevice = { ...mockDevice, DeveloperIP: "10.0.0.99" };
    const mismatchTv = await probeSamsungTv("10.0.0.55", {
      httpRequest,
      socketFactory,
      hostLanIps: ["10.0.0.40"],
    });
    assert.match(mismatchTv.diagnostic || "", /10\.0\.0\.99.*does not match.*10\.0\.0\.40/i);

    // 3. Developer Mode OFF
    mockDevice = { ...mockDevice, DeveloperMode: "0", DeveloperIP: "0.0.0.0" };
    const devOffTv = await probeSamsungTv("10.0.0.55", {
      httpRequest,
      socketFactory,
      hostLanIps: ["10.0.0.40"],
    });
    assert.equal(devOffTv.developerMode, "off");
    assert.match(devOffTv.diagnostic || "", /Developer Mode is OFF/i);

    // 4. Dev Mode ON but SDB closed -> pending cold reboot
    mockDevice = { ...mockDevice, DeveloperMode: "1", DeveloperIP: "10.0.0.40" };
    sdbOpen = false;
    const list = await discoverSamsungTvs({
      explicitIps: ["10.0.0.55", "8.8.8.8"],
      enableSsdp: false,
      sweepLocalSubnets: false,
      httpRequest,
      socketFactory,
      hostLanIps: ["10.0.0.40"],
    });
    assert.equal(list.length, 1);
    assert.equal(list[0].sdbPortOpen, false);
    assert.match(list[0].diagnostic || "", /cold-reboot/i);
  });
});

// ---------------------------------------------------------------------------
// 3. Mocked SDB (:26101) Wire Peer & End-to-End Deploy Pipeline Tests
// ---------------------------------------------------------------------------

function createMockSdbSocketFactory(handlers = {}) {
  const receivedFiles = new Map();
  const commandsSeen = [];
  let nextRemoteId = 100;

  const socketFactory = () => {
    const clientSock = new EventEmitter();
    clientSock.destroyed = false;
    let buf = Buffer.alloc(0);
    const activeStreams = new Map();

    const sendPacket = (cmd, arg0, arg1, payload) => {
      if (clientSock.destroyed) return;
      const frame = encodeSdbPacket(cmd, arg0, arg1, payload);
      // Split packets into two pieces occasionally to verify partial-read reassembly
      const mid = Math.min(11, frame.length);
      queueMicrotask(() => {
        if (!clientSock.destroyed) clientSock.emit("data", frame.subarray(0, mid));
        if (!clientSock.destroyed && mid < frame.length) {
          clientSock.emit("data", frame.subarray(mid));
        }
      });
    };

    const handleSyncData = (st, chunk) => {
      st.syncBuf = Buffer.concat([st.syncBuf, chunk]);
      while (st.syncBuf.length >= 8) {
        const tag = st.syncBuf.subarray(0, 4).toString("ascii");
        const val = st.syncBuf.readUInt32LE(4);
        if (tag === "SEND") {
          if (st.syncBuf.length < 8 + val) return;
          const spec = st.syncBuf.subarray(8, 8 + val).toString("utf8");
          st.sendPath = spec.split(",")[0];
          st.fileParts = [];
          st.syncBuf = st.syncBuf.subarray(8 + val);
        } else if (tag === "DATA") {
          if (st.syncBuf.length < 8 + val) return;
          st.fileParts.push(Buffer.from(st.syncBuf.subarray(8, 8 + val)));
          st.syncBuf = st.syncBuf.subarray(8 + val);
        } else if (tag === "DONE") {
          st.syncBuf = st.syncBuf.subarray(8);
          const fullFile = Buffer.concat(st.fileParts);
          receivedFiles.set(st.sendPath, fullFile);
          if (handlers.failPrimaryUpload && st.sendPath.includes("sdk_tools")) {
            const msg = Buffer.from("Permission denied", "utf8");
            const failHdr = Buffer.alloc(8);
            failHdr.write("FAIL", 0, 4, "ascii");
            failHdr.writeUInt32LE(msg.length, 4);
            sendPacket(SDB_CMD_WRTE, st.remoteId, st.localId, Buffer.concat([failHdr, msg]));
          } else {
            const okBuf = Buffer.alloc(8);
            okBuf.write("OKAY", 0, 4, "ascii");
            okBuf.writeUInt32LE(0, 4);
            sendPacket(SDB_CMD_WRTE, st.remoteId, st.localId, okBuf);
          }
        } else {
          return;
        }
      }
    };

    clientSock.write = (chunk) => {
      if (clientSock.destroyed) return false;
      buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (true) {
        const decoded = tryDecodeSdbPacket(buf);
        if (!decoded) break;
        buf = decoded.rest;
        const { command, arg0, arg1, payload } = decoded.packet;

        if (command === SDB_CMD_CNXN) {
          const delayMs = handlers.cnxnDelayMs || 0;
          setTimeout(() => {
            sendPacket(
              SDB_CMD_CNXN,
              SDB_PROTOCOL_VERSION,
              handlers.maxData || 65536,
              "device::ro.product.model=QN65QN90B\0"
            );
          }, delayMs);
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
            commandsSeen.push(cmd);
            const chunks =
              typeof handlers.onShell === "function" ? handlers.onShell(cmd) : [""];
            let delay = 5;
            for (const c of chunks) {
              setTimeout(() => {
                sendPacket(SDB_CMD_WRTE, remoteId, localId, Buffer.from(c, "utf8"));
              }, delay);
              delay += 10;
            }
            setTimeout(() => {
              sendPacket(SDB_CMD_CLSE, remoteId, localId);
            }, delay + 10);
          }
        } else if (command === SDB_CMD_WRTE) {
          const st = activeStreams.get(arg1);
          if (st) {
            sendPacket(SDB_CMD_OKAY, st.remoteId, st.localId);
            if (st.mode === "sync") {
              handleSyncData(st, payload);
            }
          }
        } else if (command === SDB_CMD_CLSE) {
          activeStreams.delete(arg1);
        }
      }
      return true;
    };

    clientSock.destroy = () => {
      if (clientSock.destroyed) return;
      clientSock.destroyed = true;
      clientSock.emit("close");
    };

    queueMicrotask(() => {
      if (!clientSock.destroyed) clientSock.emit("connect");
    });

    return clientSock;
  };

  return { socketFactory, receivedFiles, commandsSeen };
}

describe("@voidlink/bridge Pure-Node SDB client & full deploy pipeline", () => {
  it("handles CNXN approval callback, DUID fallback, sync:SEND streaming, and was_install progress", async () => {
    const author = generateTestSelfSignedRsaCert("Deploy Test Author");
    const distributor = generateTestSelfSignedRsaCert("Deploy Test Distributor");
    // Build a >70KB unsigned WGT so sync:SEND exercises multi-chunk DATA streaming
    const unsignedWgt = makeSampleUnsignedWgt([
      { name: "assets/big-chunk.bin", data: crypto.randomBytes(75 * 1024) },
    ]);

    const mock = createMockSdbSocketFactory({
      cnxnDelayMs: 180,
      maxData: 32768,
      onShell: (cmd) => {
        if (cmd === "0 getduid") {
          return ["sh: 0: not found\n"];
        }
        if (cmd === "cat /opt/etc/duid-gadget") {
          return ["SAMSUNGDUID98765\n"];
        }
        if (cmd.startsWith("0 was_install")) {
          return [
            "__return_cb req_id[1] pkg_type[wgt] pkgid[VdLnkTz001] key[start] val[install]\n",
            "__return_cb req_id[1] pkg_type[wgt] pkgid[VdLnkTz001] key[install_percent] val[25]\n",
            "__return_cb req_id[1] pkg_type[wgt] pkgid[VdLnkTz001] key[install_percent] val[75]\n",
            "__return_cb req_id[1] pkg_type[wgt] pkgid[VdLnkTz001] key[install_percent] val[100]\n",
            "__return_cb req_id[1] pkg_type[wgt] pkgid[VdLnkTz001] key[end] val[ok]\n",
          ];
        }
        return [""];
      },
    });

    const events = [];
    const result = await deployWgtToSamsungTv({
      tvIp: "10.0.0.55",
      unsignedWgt,
      approvalHintDelayMs: 100,
      approvalTimeoutMs: 5000,
      socketFactory: mock.socketFactory,
      author,
      distributor,
      bootstrapHost: {
        version: 1,
        id: "pc-1",
        name: "Gaming PC",
        backend: "vibepollo_native",
        baseUrl: "http://10.0.0.40:47991",
        apiToken: "tok_e2e_secret",
      },
      onProgress: (ev) => events.push(ev),
    });

    assert.equal(result.duid, "SAMSUNGDUID98765");
    assert.equal(result.injectedBootstrap, true);
    assert.equal(result.remotePath, "/home/owner/share/tmp/sdk_tools/tmp/VoidLinkTizen.wgt");

    // Verify full progress phase progression
    const phases = events.map((e) => e.phase);
    assert.ok(phases.includes("connecting"));
    assert.ok(phases.includes("awaiting_tv_approval"));
    assert.ok(phases.includes("reading_duid"));
    assert.ok(phases.includes("signing_wgt"));
    assert.ok(phases.includes("uploading"));
    assert.ok(phases.includes("installing"));
    assert.equal(phases[phases.length - 1], "complete");

    const uploadEvents = events.filter((e) => e.phase === "uploading");
    assert.ok(uploadEvents.length >= 3, "Expected multi-chunk upload progress events");
    assert.equal(uploadEvents[uploadEvents.length - 1].percent, 100);

    const installPcts = events
      .filter((e) => e.phase === "installing")
      .map((e) => e.percent);
    assert.ok(installPcts.includes(25));
    assert.ok(installPcts.includes(75));
    assert.ok(installPcts.includes(100));

    // Verify the signed WGT received over sync: on the mock TV is cryptographically valid!
    const uploadedBuf = mock.receivedFiles.get(
      "/home/owner/share/tmp/sdk_tools/tmp/VoidLinkTizen.wgt"
    );
    assert.ok(Buffer.isBuffer(uploadedBuf));
    const verified = verifyWgtSignatures(uploadedBuf);
    assert.equal(verified.valid, true, `Uploaded WGT verify failed: ${verified.errors.join("; ")}`);
    assert.equal(verified.hasBootstrapHost, true);
  });

  it("falls back to /tmp/VoidLinkTizen.wgt when primary sdk_tools upload path is refused", async () => {
    const author = generateTestSelfSignedRsaCert("Fallback Author");
    const distributor = generateTestSelfSignedRsaCert("Fallback Distributor");
    const unsignedWgt = makeSampleUnsignedWgt();

    const mock = createMockSdbSocketFactory({
      failPrimaryUpload: true,
      onShell: (cmd) => {
        if (cmd === "0 getduid") return ["TVDUIDPRIMARY01\n"];
        if (cmd.includes("/tmp/VoidLinkTizen.wgt")) {
          return [
            "__return_cb req_id[1] pkg_type[wgt] key[install_percent] val[100]\n",
            "__return_cb req_id[1] pkg_type[wgt] key[end] val[ok]\n",
          ];
        }
        return [""];
      },
    });

    const result = await deployWgtToSamsungTv({
      tvIp: "10.0.0.55",
      unsignedWgt,
      socketFactory: mock.socketFactory,
      author,
      distributor,
    });
    assert.equal(result.duid, "TVDUIDPRIMARY01");
    assert.equal(result.remotePath, "/tmp/VoidLinkTizen.wgt");
    assert.equal(result.injectedBootstrap, false);
    assert.ok(mock.receivedFiles.has("/tmp/VoidLinkTizen.wgt"));
  });

  it("uses 0 vd_appinstall first on modern retail Samsung TVs and falls back on empty stdout", async () => {
    const author = generateTestSelfSignedRsaCert("VD Author");
    const distributor = generateTestSelfSignedRsaCert("VD Distributor");
    const unsignedWgt = makeSampleUnsignedWgt();

    // 1. Primary path: modern TV supports `0 vd_appinstall`
    const mockModern = createMockSdbSocketFactory({
      onShell: (cmd) => {
        if (cmd === "0 getduid") return ["MODERNTVDUID01\n"];
        if (cmd.startsWith("0 vd_appinstall")) {
          return [
            "installing[20]\n",
            "installing[65]\n",
            "installing[100]\n",
            "install completed\n",
          ];
        }
        return [""];
      },
    });

    const modernEvents = [];
    const modernRes = await deployWgtToSamsungTv({
      tvIp: "10.0.0.55",
      unsignedWgt,
      socketFactory: mockModern.socketFactory,
      author,
      distributor,
      onProgress: (ev) => modernEvents.push(ev),
    });
    assert.equal(modernRes.duid, "MODERNTVDUID01");
    assert.ok(mockModern.commandsSeen.some((c) => c.startsWith("0 vd_appinstall")));
    assert.equal(
      mockModern.commandsSeen.some((c) => c.startsWith("0 was_install")),
      false,
      "Should not call was_install when vd_appinstall succeeds"
    );
    const modernInstallPcts = modernEvents
      .filter((e) => e.phase === "installing")
      .map((e) => e.percent);
    assert.ok(modernInstallPcts.includes(20));
    assert.ok(modernInstallPcts.includes(65));
    assert.ok(modernInstallPcts.includes(100));

    // 2. Empty stdout fallback: vd_appinstall -> was_install -> pkgcmd
    const mockPkgcmd = createMockSdbSocketFactory({
      onShell: (cmd) => {
        if (cmd === "0 getduid") return ["LEGACYTVID002\n"];
        if (cmd.startsWith("pkgcmd")) {
          return [
            "__return_cb req_id[1] pkg_type[wgt] key[install_percent] val[100]\n",
            "__return_cb req_id[1] pkg_type[wgt] key[end] val[ok]\n",
          ];
        }
        return [""];
      },
    });

    const pkgRes = await deployWgtToSamsungTv({
      tvIp: "10.0.0.55",
      unsignedWgt,
      socketFactory: mockPkgcmd.socketFactory,
      author,
      distributor,
    });
    assert.equal(pkgRes.duid, "LEGACYTVID002");
    assert.ok(mockPkgcmd.commandsSeen.some((c) => c.startsWith("0 vd_appinstall")));
    assert.ok(mockPkgcmd.commandsSeen.some((c) => c.startsWith("0 was_install")));
    assert.ok(mockPkgcmd.commandsSeen.some((c) => c.startsWith("pkgcmd")));

    // 3. All install commands return empty stdout -> real diagnostic error (NEVER "Installing on TV…")
    const mockSilent = createMockSdbSocketFactory({
      onShell: (cmd) => (cmd === "0 getduid" ? ["SILENTTVDUID03\n"] : [""]),
    });

    await assert.rejects(
      () =>
        deployWgtToSamsungTv({
          tvIp: "10.0.0.55",
          unsignedWgt,
          socketFactory: mockSilent.socketFactory,
          author,
          distributor,
        }),
      (err) => {
        assert.equal(err.code, "INSTALL_INCOMPLETE");
        assert.equal(err.message.includes("Installing on TV"), false);
        assert.match(err.message, /vd_appinstall.*was_install.*pkgcmd/i);
        return true;
      }
    );
  });

  it("parses vd_appinstall and was_install errors (-11 / -12 / 118) and rejects non-local hosts", async () => {
    const vdProgress = parseTizenInstallOutput("installing[42]\n");
    assert.equal(vdProgress.percent, 42);
    assert.equal(vdProgress.finished, false);
    assert.equal(vdProgress.ok, false);

    const vdOk = parseTizenInstallOutput("installing[100]\ninstall completed\n");
    assert.equal(vdOk.percent, 100);
    assert.equal(vdOk.finished, true);
    assert.equal(vdOk.ok, true);

    const vdErr11 = parseTizenInstallOutput(
      "install failed[118, -11], reason: Author certificate not match\n"
    );
    assert.equal(vdErr11.finished, true);
    assert.equal(vdErr11.ok, false);
    assert.equal(vdErr11.errorCode, "-11");
    assert.match(vdErr11.message, /Author certificate not match/i);
    assert.match(vdErr11.message, /Delete the existing VoidLink app/i);

    const vdErr12 = parseTizenInstallOutput(
      "install failed[118, -12], reason: Invalid format of certificate in signature.:<-2>\n"
    );
    assert.equal(vdErr12.finished, true);
    assert.equal(vdErr12.ok, false);
    assert.equal(vdErr12.errorCode, "-12");
    assert.match(vdErr12.message, /Invalid format of certificate in signature/i);

    const certErr = parseTizenInstallOutput(
      "__return_cb req_id[1] pkg_type[wgt] key[error] val[-11]\n" +
        "__return_cb req_id[1] key[end] val[fail]\n"
    );
    assert.equal(certErr.ok, false);
    assert.equal(certErr.errorCode, "-11");
    assert.match(certErr.message, /Delete the existing VoidLink app/i);

    const err118 = parseTizenInstallOutput("processing result : General error [118] failed");
    assert.equal(err118.ok, false);
    assert.equal(err118.errorCode, "118");
    assert.match(err118.message, /certificate mismatch.*DUID/i);

    const client = createSdbClient({ host: "8.8.8.8" });
    await assert.rejects(() => client.connect(), (err) => err.code === "FORBIDDEN_NETWORK");
  });
});
