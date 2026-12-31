/**
 * Zero-Dependency Multi-TV Samsung Certificate Store, Pure-Node ASN.1 DER
 * PKCS#10 CSR Builder, Samsung VD OAuth Certificate Client & `.p12`/PEM Importer.
 *
 * Uses ONLY built-in Node.js modules (`node:child_process`, `node:crypto`,
 * `node:fs`, `node:https`, `node:os`, `node:path`).
 *
 * Security & Lifecycle Guarantees:
 *  - NEVER logs private keys, `.p12` passwords, or Samsung OAuth access tokens.
 *  - Stores certs under `%ProgramData%\VoidLinkBridge\certs` on Windows (falling
 *    back to `%LOCALAPPDATA%\VoidLinkBridge\certs` if non-elevated/non-writable),
 *    or `VOIDLINK_CERT_DIR` / `~/.voidlink-bridge/certs` on macOS/Linux.
 *  - Locks down permissions (`0o700`/`0o600` on POSIX, `icacls` Administrators/
 *    SYSTEM/CurrentUser on Windows).
 *  - Keeps Author credentials PERMANENT across updates so Tizen performs in-place
 *    upgrades without `[118, -11]` author mismatch errors or wiping TV `localStorage`.
 *  - Tracks `knownDuids` so already-covered TVs deploy with 0 logins and adding a
 *    2nd/3rd TV re-issues ONLY the Distributor cert with `[...existingDuids, newDuid]`.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { extractPemCertBodies, registerPkcs12Adapter } from "./wgt-signer.mjs";

/** @typedef {import("./wgt-signer.mjs").PemCredentialSet} PemCredentialSet */
/** @typedef {import("./wgt-signer.mjs").Pkcs12Adapter} Pkcs12Adapter */

export const CERT_METADATA_FILENAME = "cert-metadata.json";
export const AUTHOR_KEY_FILENAME = "author.key.pem";
export const AUTHOR_CERT_FILENAME = "author.cert.pem";
export const DISTRIBUTOR_KEY_FILENAME = "distributor.key.pem";
export const DISTRIBUTOR_CERT_FILENAME = "distributor.cert.pem";

export const SAMSUNG_OAUTH_AUTHORIZE_URL =
  "https://account.samsung.com/accounts/v1/TizenVD/signInGate";
export const SAMSUNG_VD_AUTHOR_API_URL =
  "https://dev.tizen.samsung.com/apis/v2/authors";
export const SAMSUNG_VD_DISTRIBUTOR_API_URL =
  "https://dev.tizen.samsung.com/apis/v2/distributors";
export const SAMSUNG_TIZEN_VD_CLIENT_ID = "v285116220";

/**
 * @typedef {{
 *   subject: string,
 *   validFrom: string,
 *   validTo: string,
 *   source: string,
 *   updatedAt: string,
 *   privilegeLevel?: string,
 * }} CertSummaryMetadata
 *
 * @typedef {{
 *   version: 1,
 *   author: CertSummaryMetadata | null,
 *   distributor: CertSummaryMetadata | null,
 *   knownDuids: string[],
 * }} CertStoreMetadata
 */

// ---------------------------------------------------------------------------
// Storage Path Resolution & OS Permission Tightening
// ---------------------------------------------------------------------------

/**
 * Checks whether `dirPath` can be created and written to by the current process.
 * @param {string} dirPath
 * @returns {boolean}
 */
function ensureWritableDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    const probe = path.join(dirPath, `.write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, "ok", { mode: 0o600 });
    fs.rmSync(probe, { force: true });
    return true;
  } catch (_err) {
    return false;
  }
}

/**
 * Resolves the certificate store directory with automatic Windows ProgramData ->
 * LocalAppData fallback and `VOIDLINK_CERT_DIR` override support.
 *
 * @param {string} [overrideDir]
 * @returns {string}
 */
export function resolveCertStoreDir(overrideDir) {
  const explicit =
    (typeof overrideDir === "string" && overrideDir.trim()) ||
    (typeof process.env.VOIDLINK_CERT_DIR === "string" && process.env.VOIDLINK_CERT_DIR.trim()) ||
    "";
  if (explicit) {
    return path.resolve(explicit);
  }

  if (process.platform === "win32") {
    const programData = process.env.ProgramData || process.env.ALLUSERSPROFILE || "C:\\ProgramData";
    const preferred = path.join(programData, "VoidLinkBridge", "certs");
    if (ensureWritableDir(preferred)) {
      return preferred;
    }
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "VoidLinkBridge", "certs");
  }

  return path.join(os.homedir(), ".voidlink-bridge", "certs");
}

/**
 * Applies strict owner/admin-only permissions (`0o700`/`0o600` POSIX, `icacls` on Windows).
 * Best-effort: never throws if ACL tool is unavailable.
 *
 * @param {string} targetPath
 * @param {boolean} isDir
 */
export function lockdownPathPermissions(targetPath, isDir) {
  try {
    fs.chmodSync(targetPath, isDir ? 0o700 : 0o600);
  } catch (_err) {}

  if (process.platform === "win32") {
    try {
      const inherit = isDir ? "(OI)(CI)F" : "F";
      const args = [
        targetPath,
        "/inheritance:r",
        "/grant:r",
        `*S-1-5-18:${inherit}`, // SYSTEM
        "/grant:r",
        `*S-1-5-32-544:${inherit}`, // Builtin Administrators
      ];
      const currentUser = os.userInfo().username;
      if (currentUser) {
        args.push("/grant:r", `${currentUser}:${inherit}`);
      }
      execFileSync("icacls", args, { stdio: "ignore", windowsHide: true, timeout: 5000 });
    } catch (_err) {}
  }
}

// ---------------------------------------------------------------------------
// Pure-Node ASN.1 DER PKCS#10 CSR Builder & Verifier (RFC 2986, Zero-Dep)
// ---------------------------------------------------------------------------

/** @param {number} len */
function derLen(len) {
  if (len < 0x80) return Buffer.from([len]);
  /** @type {number[]} */
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

/**
 * @param {number} tag
 * @param {Buffer} body
 */
function derTag(tag, body) {
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
}

/** @param {Buffer[]} items */
function derSeq(...items) {
  return derTag(0x30, Buffer.concat(items));
}

/** @param {Buffer[]} items */
function derSet(...items) {
  return derTag(0x31, Buffer.concat(items));
}

/** @param {number} num */
function derIntSmall(num) {
  return derTag(0x02, Buffer.from([num & 0xff]));
}

/**
 * Encodes an unsigned big-endian integer buffer as a positive ASN.1 DER INTEGER.
 * @param {Buffer} buf
 */
function derUnsignedInt(buf) {
  let start = 0;
  while (start < buf.length - 1 && buf[start] === 0x00) {
    start += 1;
  }
  let trimmed = buf.subarray(start);
  if (trimmed.length === 0) {
    trimmed = Buffer.from([0x00]);
  } else if (trimmed[0] & 0x80) {
    trimmed = Buffer.concat([Buffer.from([0x00]), trimmed]);
  }
  return derTag(0x02, trimmed);
}

/**
 * ASN.1 DER-encodes .NET `RSAParameters` (`Modulus`, `Exponent`, `D`, `P`, `Q`,
 * `DP`, `DQ`, `InverseQ`) into a standard PKCS#8 `PRIVATE KEY` PEM string.
 *
 * @param {{
 *   modulus: string | Buffer,
 *   exponent: string | Buffer,
 *   d: string | Buffer,
 *   p: string | Buffer,
 *   q: string | Buffer,
 *   dp: string | Buffer,
 *   dq: string | Buffer,
 *   inverseQ: string | Buffer,
 * }} rsaParams
 * @returns {string}
 */
export function encodeRsaParamsToPkcs8Pem(rsaParams) {
  /** @param {string | Buffer} val @param {string} label */
  const toBytes = (val, label) => {
    if (Buffer.isBuffer(val) && val.length > 0) return val;
    if (typeof val === "string" && val.trim()) {
      return Buffer.from(val.replace(/\s+/g, ""), "base64");
    }
    throw new Error(`Missing RSA parameter "${label}" while encoding PKCS#8 private key.`);
  };

  const pkcs1Der = derSeq(
    derIntSmall(0),
    derUnsignedInt(toBytes(rsaParams.modulus, "modulus")),
    derUnsignedInt(toBytes(rsaParams.exponent, "exponent")),
    derUnsignedInt(toBytes(rsaParams.d, "d")),
    derUnsignedInt(toBytes(rsaParams.p, "p")),
    derUnsignedInt(toBytes(rsaParams.q, "q")),
    derUnsignedInt(toBytes(rsaParams.dp, "dp")),
    derUnsignedInt(toBytes(rsaParams.dq, "dq")),
    derUnsignedInt(toBytes(rsaParams.inverseQ, "inverseQ"))
  );

  // AlgorithmIdentifier: rsaEncryption (1.2.840.113549.1.1.1) + NULL
  const algId = derSeq(derOid("1.2.840.113549.1.1.1"), derTag(0x05, Buffer.alloc(0)));
  const pkcs8Der = derSeq(derIntSmall(0), algId, derOctetString(pkcs1Der));
  const b64 = pkcs8Der.toString("base64");
  return (
    "-----BEGIN PRIVATE KEY-----\n" +
    (b64.match(/.{1,64}/g) || [b64]).join("\n") +
    "\n-----END PRIVATE KEY-----\n"
  );
}

/** @param {string} oidStr */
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

/** @param {Buffer} buf */
function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

/** @param {Buffer} buf */
function derOctetString(buf) {
  return derTag(0x04, buf);
}

/** @param {string} str */
function derUtf8(str) {
  return derTag(0x0c, Buffer.from(str, "utf8"));
}

/** @param {string} str */
function derIa5(str) {
  return derTag(0x16, Buffer.from(str, "ascii"));
}

/** @param {string} str */
function derPrintable(str) {
  return derTag(0x13, Buffer.from(str, "ascii"));
}

/**
 * Normalizes a list of Samsung TV DUIDs (trimmed, non-empty, unique, preserving order).
 * @param {readonly string[] | undefined} duids
 * @returns {string[]}
 */
export function normalizeDuidList(duids) {
  if (!Array.isArray(duids)) return [];
  /** @type {string[]} */
  const out = [];
  for (const raw of duids) {
    if (typeof raw !== "string") continue;
    const clean = raw.trim();
    if (!clean || !/^[A-Za-z0-9_-]{8,64}$/.test(clean)) continue;
    if (!out.includes(clean)) {
      out.push(clean);
    }
  }
  return out;
}

/**
 * Builds an RFC 2986 PKCS#10 Certificate Signing Request (CSR) in PEM format
 * using pure Node `node:crypto` RSA-SHA256 + ASN.1 DER encoding.
 * Optionally embeds Samsung Distributor `subjectAltName` `URN:tizen:deviceid=<DUID>`
 * URI entries in a PKCS#9 `extensionRequest` (`1.2.840.113549.1.9.14`) attribute.
 *
 * @param {{
 *   commonName: string,
 *   organization?: string,
 *   organizationalUnit?: string,
 *   country?: string,
 *   email?: string,
 *   duids?: readonly string[],
 *   privateKey?: crypto.KeyObject | string | Buffer,
 * }} options
 * @returns {{ csrPem: string, privateKeyPem: string, publicKeyPem: string }}
 */
export function buildPkcs10CsrPem(options) {
  const cn = String(options.commonName || "VoidLink").trim().slice(0, 64) || "VoidLink";

  /** @type {crypto.KeyObject} */
  let privKey;
  /** @type {crypto.KeyObject} */
  let pubKey;
  if (options.privateKey) {
    privKey =
      options.privateKey instanceof crypto.KeyObject
        ? options.privateKey
        : crypto.createPrivateKey(options.privateKey);
    pubKey = crypto.createPublicKey(privKey);
  } else {
    const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    privKey = pair.privateKey;
    pubKey = pair.publicKey;
  }

  /** @type {Buffer[]} */
  const rdns = [];
  if (options.country && /^[A-Za-z]{2}$/.test(options.country.trim())) {
    rdns.push(derSet(derSeq(derOid("2.5.4.6"), derPrintable(options.country.trim().toUpperCase()))));
  }
  if (options.organization && options.organization.trim()) {
    rdns.push(derSet(derSeq(derOid("2.5.4.10"), derUtf8(options.organization.trim()))));
  }
  if (options.organizationalUnit && options.organizationalUnit.trim()) {
    rdns.push(derSet(derSeq(derOid("2.5.4.11"), derUtf8(options.organizationalUnit.trim()))));
  }
  rdns.push(derSet(derSeq(derOid("2.5.4.3"), derUtf8(cn))));
  if (options.email && options.email.trim()) {
    rdns.push(derSet(derSeq(derOid("1.2.840.113549.1.9.1"), derIa5(options.email.trim()))));
  }

  const subject = derSeq(...rdns);
  const spkiDer = pubKey.export({ type: "spki", format: "der" });

  // Optional PKCS#9 extensionRequest with Samsung Tizen Distributor DUIDs in subjectAltName
  const normalizedDuids = normalizeDuidList(options.duids);
  /** @type {Buffer[]} */
  const attrList = [];
  if (normalizedDuids.length > 0) {
    const uriEntries = normalizedDuids.map((duid) =>
      // GeneralName [6] IMPLICIT IA5String (uniformResourceIdentifier)
      derTag(0x86, Buffer.from(`URN:tizen:deviceid=${duid}`, "ascii"))
    );
    const sanExt = derSeq(
      derOid("2.5.29.17"), // id-ce-subjectAltName
      derOctetString(derSeq(...uriEntries))
    );
    const extReqAttr = derSeq(
      derOid("1.2.840.113549.1.9.14"), // pkcs-9-at-extensionRequest
      derSet(derSeq(sanExt))
    );
    attrList.push(extReqAttr);
  }

  // Attributes [0] IMPLICIT Attributes
  const attributes = derTag(0xa0, Buffer.concat(attrList));
  const certReqInfo = derSeq(derIntSmall(0), subject, Buffer.from(spkiDer), attributes);

  // sha256WithRSAEncryption (1.2.840.113549.1.1.11) + NULL
  const sigAlg = derSeq(derOid("1.2.840.113549.1.1.11"), derTag(0x05, Buffer.alloc(0)));
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(certReqInfo);
  signer.end();
  const signature = signer.sign(privKey);

  const fullCsrDer = derSeq(certReqInfo, sigAlg, derBitString(signature));
  const b64 = fullCsrDer.toString("base64");
  const csrPem =
    "-----BEGIN CERTIFICATE REQUEST-----\n" +
    (b64.match(/.{1,64}/g) || [b64]).join("\n") +
    "\n-----END CERTIFICATE REQUEST-----\n";

  return {
    csrPem,
    privateKeyPem: privKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKeyPem: pubKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

/**
 * Minimal ASN.1 DER element reader for CSR verification.
 * @param {Buffer} buf
 * @param {number} offset
 * @returns {{ tag: number, headerLen: number, contentLen: number, totalLen: number, content: Buffer, raw: Buffer }}
 */
function readDerElement(buf, offset) {
  if (offset + 2 > buf.length) {
    throw new Error("Truncated DER element");
  }
  const tag = buf[offset];
  let lenByte = buf[offset + 1];
  let headerLen = 2;
  let contentLen = lenByte;
  if ((lenByte & 0x80) !== 0) {
    const numOctets = lenByte & 0x7f;
    if (numOctets === 0 || numOctets > 4 || offset + 2 + numOctets > buf.length) {
      throw new Error("Invalid DER length encoding");
    }
    contentLen = 0;
    for (let i = 0; i < numOctets; i += 1) {
      contentLen = (contentLen << 8) | buf[offset + 2 + i];
    }
    headerLen = 2 + numOctets;
  }
  const totalLen = headerLen + contentLen;
  if (offset + totalLen > buf.length) {
    throw new Error("DER element extends past buffer end");
  }
  return {
    tag,
    headerLen,
    contentLen,
    totalLen,
    content: buf.subarray(offset + headerLen, offset + totalLen),
    raw: buf.subarray(offset, offset + totalLen),
  };
}

/**
 * Cryptographically verifies an RFC 2986 PKCS#10 PEM CSR (RSA-SHA256 signature
 * over `CertificationRequestInfo` using the embedded SubjectPublicKeyInfo) and
 * extracts any embedded Samsung `URN:tizen:deviceid=<DUID>` entries.
 *
 * @param {string} csrPem
 * @returns {{ valid: boolean, duids: string[] }}
 */
export function verifyPkcs10CsrPem(csrPem) {
  const match = String(csrPem || "").match(
    /-----BEGIN CERTIFICATE REQUEST-----([\s\S]*?)-----END CERTIFICATE REQUEST-----/
  );
  if (!match) {
    return { valid: false, duids: [] };
  }
  try {
    const der = Buffer.from(match[1].replace(/\s+/g, ""), "base64");
    const outer = readDerElement(der, 0);
    if (outer.tag !== 0x30) return { valid: false, duids: [] };

    let pos = 0;
    const certReqInfo = readDerElement(outer.content, pos);
    pos += certReqInfo.totalLen;
    const sigAlg = readDerElement(outer.content, pos);
    pos += sigAlg.totalLen;
    const sigBitStr = readDerElement(outer.content, pos);
    if (certReqInfo.tag !== 0x30 || sigBitStr.tag !== 0x03 || sigBitStr.content.length < 2) {
      return { valid: false, duids: [] };
    }

    // Parse CertificationRequestInfo: version, subject, subjectPKInfo, attributes
    let innerPos = 0;
    const verEl = readDerElement(certReqInfo.content, innerPos);
    innerPos += verEl.totalLen;
    const subjEl = readDerElement(certReqInfo.content, innerPos);
    innerPos += subjEl.totalLen;
    const spkiEl = readDerElement(certReqInfo.content, innerPos);

    const publicKey = crypto.createPublicKey({
      key: spkiEl.raw,
      format: "der",
      type: "spki",
    });
    const sigBytes = sigBitStr.content.subarray(1); // skip unused-bits byte
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(certReqInfo.raw);
    verifier.end();
    const valid = verifier.verify(publicKey, sigBytes);

    // Extract any embedded URN:tizen:deviceid=<DUID> markers from CertificationRequestInfo
    const asciiText = certReqInfo.raw.toString("latin1");
    /** @type {string[]} */
    const duids = [];
    const duidRe = /URN:tizen:deviceid=([A-Za-z0-9_-]{8,64})/gi;
    let m;
    while ((m = duidRe.exec(asciiText)) !== null) {
      if (!duids.includes(m[1])) {
        duids.push(m[1]);
      }
    }

    return { valid, duids };
  } catch (_err) {
    return { valid: false, duids: [] };
  }
}

// ---------------------------------------------------------------------------
// X.509 Validation & DUID Extraction
// ---------------------------------------------------------------------------

/**
 * Extracts `URN:tizen:deviceid=<DUID>` values from a Samsung Distributor X.509 cert.
 * @param {crypto.X509Certificate} x509
 * @returns {string[]}
 */
export function extractDuidsFromX509(x509) {
  const san = String(x509.subjectAltName || "");
  /** @type {string[]} */
  const duids = [];
  const re = /URN:tizen:deviceid=([A-Za-z0-9_-]{8,64})/gi;
  let m;
  while ((m = re.exec(san)) !== null) {
    if (!duids.includes(m[1])) {
      duids.push(m[1]);
    }
  }
  return duids;
}

/**
 * Validates that a PEM private key and PEM certificate chain are well-formed and
 * cryptographically match, returning normalized PEM strings & non-secret metadata.
 *
 * @param {string | Buffer} keyPem
 * @param {string | readonly string[]} certPemOrList
 * @param {string} source
 * @param {string} [privilegeLevel]
 * @returns {{
 *   keyPem: string,
 *   certChainPem: string,
 *   summary: CertSummaryMetadata,
 *   certDuids: string[],
 * }}
 */
export function validatePemKeyCertPair(keyPem, certPemOrList, source, privilegeLevel) {
  const privateKey = crypto.createPrivateKey(keyPem);
  const derivedPubDer = crypto
    .createPublicKey(privateKey)
    .export({ type: "spki", format: "der" });

  const bodies = extractPemCertBodies(certPemOrList);
  const pemBlocks = bodies.map(
    (b) =>
      "-----BEGIN CERTIFICATE-----\n" +
      (b.match(/.{1,64}/g) || [b]).join("\n") +
      "\n-----END CERTIFICATE-----"
  );
  const leafX509 = new crypto.X509Certificate(pemBlocks[0]);
  const certPubDer = leafX509.publicKey.export({ type: "spki", format: "der" });

  if (!Buffer.from(derivedPubDer).equals(Buffer.from(certPubDer))) {
    throw new Error("Private key does not match the provided X.509 certificate public key.");
  }

  return {
    keyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    certChainPem: pemBlocks.join("\n") + "\n",
    summary: {
      subject: leafX509.subject.replace(/\r?\n/g, ", "),
      validFrom: leafX509.validFrom,
      validTo: leafX509.validTo,
      source,
      updatedAt: new Date().toISOString(),
      ...(privilegeLevel ? { privilegeLevel } : {}),
    },
    certDuids: extractDuidsFromX509(leafX509),
  };
}

// ---------------------------------------------------------------------------
// Samsung Account OAuth & VD Certificate Issuance Client
// ---------------------------------------------------------------------------

/**
 * Builds the guided Samsung Account OAuth sign-in URL for Tizen VD certificate issuance.
 * @param {{ redirectUri?: string, state?: string, clientId?: string }} [options]
 * @returns {string}
 */
export function buildSamsungOAuthStartUrl(options = {}) {
  const clientId = options.clientId || SAMSUNG_TIZEN_VD_CLIENT_ID;
  const redirectUri = options.redirectUri || "https://dev.tizen.samsung.com/apis/v2/oauth/callback";
  const state = options.state || crypto.randomBytes(16).toString("hex");
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "token",
    scope: "tizen.certificate",
    state,
  });
  return `${SAMSUNG_OAUTH_AUTHORIZE_URL}?${params.toString()}`;
}

/**
 * Submits a PKCS#10 CSR + Samsung Account OAuth access token to Samsung's VD
 * Author or Distributor certificate issuance endpoint (zero-dep `node:https`).
 * Never logs the OAuth `accessToken`.
 *
 * @param {{
 *   role: "author" | "distributor",
 *   accessToken: string,
 *   userId: string,
 *   csrPem: string,
 *   email?: string,
 *   privilegeLevel?: "public" | "partner",
 *   duids?: readonly string[],
 *   endpointUrl?: string,
 *   httpsRequest?: typeof https.request,
 *   timeoutMs?: number,
 * }} params
 * @returns {Promise<{ certChainPem: string }>}
 */
export function requestSamsungVdCertificate(params) {
  const endpoint =
    params.endpointUrl ||
    (params.role === "author" ? SAMSUNG_VD_AUTHOR_API_URL : SAMSUNG_VD_DISTRIBUTOR_API_URL);
  const parsedUrl = new URL(endpoint);
  const requestFn = params.httpsRequest || https.request;
  const timeoutMs = Math.max(2000, Number(params.timeoutMs) || 20000);

  const boundary = `----VoidLinkBoundary${crypto.randomBytes(12).toString("hex")}`;
  /** @type {Array<{ name: string, value: string, filename?: string, contentType?: string }>} */
  const fields = [
    { name: "access_token", value: String(params.accessToken || "").trim() },
    { name: "user_id", value: String(params.userId || "").trim() },
    { name: "platform", value: "VD" },
    {
      name: "csr",
      value: params.csrPem,
      filename: params.role === "author" ? "author.csr" : "distributor.csr",
      contentType: "application/pkcs10",
    },
  ];
  if (params.email) {
    fields.push({ name: "user_email", value: params.email.trim() });
  }
  if (params.role === "distributor") {
    fields.push({ name: "privilege_level", value: params.privilegeLevel || "public" });
    const duids = normalizeDuidList(params.duids);
    for (const duid of duids) {
      fields.push({ name: "duid", value: duid });
    }
  }

  /** @type {Buffer[]} */
  const bodyParts = [];
  for (const field of fields) {
    const disp = field.filename
      ? `Content-Disposition: form-data; name="${field.name}"; filename="${field.filename}"\r\nContent-Type: ${field.contentType || "application/octet-stream"}`
      : `Content-Disposition: form-data; name="${field.name}"`;
    bodyParts.push(
      Buffer.from(`--${boundary}\r\n${disp}\r\n\r\n${field.value}\r\n`, "utf8")
    );
  }
  bodyParts.push(Buffer.from(`--${boundary}--\r\n`, "utf8"));
  const bodyBuf = Buffer.concat(bodyParts);

  return new Promise((resolve, reject) => {
    const req = requestFn(
      {
        hostname: parsedUrl.hostname,
        port: Number(parsedUrl.port) || 443,
        path: parsedUrl.pathname + parsedUrl.search,
        method: "POST",
        timeout: timeoutMs,
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": String(bodyBuf.length),
          Accept: "application/x-pem-file, application/json, text/plain",
        },
      },
      (res) => {
        /** @type {Buffer[]} */
        const chunks = [];
        res.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const code = res.statusCode || 502;
          if (code < 200 || code >= 300) {
            reject(
              new Error(
                `Samsung VD ${params.role} certificate API returned HTTP ${code}. Verify your Samsung Account OAuth token and retry.`
              )
            );
            return;
          }

          // Response may be raw PEM chain OR JSON containing `{ certificate, chain }` / `{ cert }`
          if (text.includes("-----BEGIN CERTIFICATE-----")) {
            resolve({ certChainPem: text.trim() + "\n" });
            return;
          }
          try {
            const json = JSON.parse(text);
            const rawCert =
              (json && typeof json.certificate === "string" && json.certificate) ||
              (json && typeof json.cert === "string" && json.cert) ||
              "";
            const rawChain =
              (json && typeof json.chain === "string" && json.chain) || "";
            if (rawCert) {
              const combined = rawChain ? `${rawCert}\n${rawChain}` : rawCert;
              const bodies = extractPemCertBodies(combined);
              const pem = bodies
                .map(
                  (b) =>
                    "-----BEGIN CERTIFICATE-----\n" +
                    (b.match(/.{1,64}/g) || [b]).join("\n") +
                    "\n-----END CERTIFICATE-----"
                )
                .join("\n") + "\n";
              resolve({ certChainPem: pem });
              return;
            }
          } catch (_err) {}
          reject(
            new Error(
              `Samsung VD ${params.role} certificate API did not return a valid X.509 certificate.`
            )
          );
        });
        res.on("error", reject);
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error(`Samsung VD ${params.role} certificate request timed out.`));
    });
    req.on("error", reject);
    req.write(bodyBuf);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Built-in OS PKCS#12 (.p12) Fallback Adapter (Windows PowerShell / OpenSSL)
// Never passes passwords via CLI arguments or logs them!
// ---------------------------------------------------------------------------

/**
 * Builds the pure-ASCII Windows PowerShell 5.1+ (.NET Framework 4.x & .NET Core)
 * script used to extract an RSA private key and leaf-first X.509 certificate chain
 * from a PKCS#12 `.p12` file without leaking the password on the command line.
 *
 * - Drops `EphemeralKeySet` if unsupported by legacy CSP export (uses `Exportable`
 *   and calls `$c.Reset()` on every certificate in a `finally` block).
 * - Sorts leaf certificates (`$c.HasPrivateKey`) ahead of CA certificates.
 * - Uses `ExportPkcs8PrivateKey()` when available (.NET Core / PowerShell 7+),
 *   falling back to `([System.Security.Cryptography.RSA]$c.PrivateKey).ExportParameters($true)`
 *   on Windows PowerShell 5.1 (.NET Framework 4.x).
 *
 * @returns {string}
 */
export function buildWin32Pkcs12ExtractScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    "$p12Path = $env:VL_P12_PATH",
    "$pw = $env:VL_P12_PW",
    "$flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable",
    "$col = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2Collection",
    "try {",
    "  $col.Import($p12Path, $pw, $flags)",
    "  $keyPem = ''",
    "  $rsaParams = $null",
    "  $leafCerts = New-Object System.Collections.Generic.List[string]",
    "  $caCerts = New-Object System.Collections.Generic.List[string]",
    "  foreach ($c in $col) {",
    "    $b64 = [Convert]::ToBase64String($c.RawData, [Base64FormattingOptions]::InsertLineBreaks)",
    "    $pem = \"-----BEGIN CERTIFICATE-----`n$b64`n-----END CERTIFICATE-----\"",
    "    if ($c.HasPrivateKey) {",
    "      $leafCerts.Add($pem)",
    "      if (-not $keyPem -and $null -eq $rsaParams) {",
    "        $rsa = $null",
    "        try {",
    "          $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($c)",
    "        } catch {}",
    "        if ($null -eq $rsa) {",
    "          $rsa = [System.Security.Cryptography.RSA]$c.PrivateKey",
    "        }",
    "        if ($null -ne $rsa) {",
    "          if ($null -ne $rsa.PSObject.Methods['ExportPkcs8PrivateKey']) {",
    "            $pkDer = $rsa.ExportPkcs8PrivateKey()",
    "            $pkB64 = [Convert]::ToBase64String($pkDer, [Base64FormattingOptions]::InsertLineBreaks)",
    "            $keyPem = \"-----BEGIN PRIVATE KEY-----`n$pkB64`n-----END PRIVATE KEY-----\"",
    "          } else {",
    "            try {",
    "              $p = $rsa.ExportParameters($true)",
    "            } catch {",
    "              $p = ([System.Security.Cryptography.RSA]$c.PrivateKey).ExportParameters($true)",
    "            }",
    "            $rsaParams = @{",
    "              modulus = [Convert]::ToBase64String($p.Modulus)",
    "              exponent = [Convert]::ToBase64String($p.Exponent)",
    "              d = [Convert]::ToBase64String($p.D)",
    "              p = [Convert]::ToBase64String($p.P)",
    "              q = [Convert]::ToBase64String($p.Q)",
    "              dp = [Convert]::ToBase64String($p.DP)",
    "              dq = [Convert]::ToBase64String($p.DQ)",
    "              inverseQ = [Convert]::ToBase64String($p.InverseQ)",
    "            }",
    "          }",
    "        }",
    "      }",
    "    } else {",
    "      $caCerts.Add($pem)",
    "    }",
    "  }",
    "  $certs = New-Object System.Collections.Generic.List[string]",
    "  foreach ($lc in $leafCerts) { $certs.Add($lc) }",
    "  foreach ($cc in $caCerts) { $certs.Add($cc) }",
    "  @{ key = $keyPem; rsaParams = $rsaParams; certs = @($certs.ToArray()) } | ConvertTo-Json -Depth 4 -Compress",
    "} finally {",
    "  foreach ($c in $col) {",
    "    try { $c.Reset() } catch {}",
    "  }",
    "}",
  ].join("\n");
}

/**
 * Parses JSON output from `buildWin32Pkcs12ExtractScript()`, converting fallback
 * `.NET Framework 4.x` `rsaParams` into a PKCS#8 `PRIVATE KEY` PEM when present.
 *
 * @param {string} rawJson
 * @returns {PemCredentialSet}
 */
export function parseWin32Pkcs12Output(rawJson) {
  const parsed = JSON.parse(String(rawJson || "").trim());
  /** @type {string[]} */
  const certs = Array.isArray(parsed && parsed.certs)
    ? parsed.certs.filter(
        (/** @type {unknown} */ c) => typeof c === "string" && c.trim().length > 0
      )
    : parsed && typeof parsed.certs === "string" && parsed.certs.trim()
      ? [parsed.certs]
      : [];

  let keyPem = parsed && typeof parsed.key === "string" ? parsed.key.trim() : "";
  if (!keyPem && parsed && parsed.rsaParams && typeof parsed.rsaParams === "object") {
    keyPem = encodeRsaParamsToPkcs8Pem(parsed.rsaParams);
  }

  if (!keyPem || certs.length === 0) {
    throw new Error("Could not extract RSA private key and X.509 certificate from .p12 bundle.");
  }
  return { key: keyPem, certs };
}

/**
 * Extracts PEM `{ key, certs }` from a PKCS#12 `.p12` buffer using Windows
 * `X509Certificate2` (handles legacy RC2-encrypted Tizen Studio `.p12` files
 * on both Windows PowerShell 5.1 / .NET Framework 4.x and .NET Core)
 * or `openssl pkcs12` on macOS/Linux. Passes the password strictly via environment
 * variable / stdin — never on the command line or in logs.
 *
 * @param {Buffer} p12Buffer
 * @param {string} password
 * @returns {PemCredentialSet}
 */
export function extractPkcs12ViaOsNative(p12Buffer, password) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "voidlink-p12-"));
  const p12Path = path.join(tmpDir, "bundle.p12");
  try {
    fs.writeFileSync(p12Path, p12Buffer, { mode: 0o600 });

    if (process.platform === "win32") {
      const psScript = buildWin32Pkcs12ExtractScript();
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psScript],
        {
          env: { ...process.env, VL_P12_PATH: p12Path, VL_P12_PW: String(password || "") },
          encoding: "utf8",
          windowsHide: true,
          timeout: 15000,
        }
      );
      return parseWin32Pkcs12Output(out);
    }

    // macOS / Linux fallback via `openssl pkcs12` (passing password via env var `VL_P12_PW`)
    const tryOpenSsl = (/** @type {string[]} */ extraFlags) => {
      const keyOut = execFileSync(
        "openssl",
        ["pkcs12", "-in", p12Path, "-nocerts", "-nodes", "-passin", "env:VL_P12_PW", ...extraFlags],
        {
          env: { ...process.env, VL_P12_PW: String(password || "") },
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 10000,
        }
      );
      const certOut = execFileSync(
        "openssl",
        ["pkcs12", "-in", p12Path, "-nokeys", "-passin", "env:VL_P12_PW", ...extraFlags],
        {
          env: { ...process.env, VL_P12_PW: String(password || "") },
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 10000,
        }
      );
      return { key: keyOut, certs: certOut };
    };

    try {
      return tryOpenSsl([]);
    } catch (_err) {
      // OpenSSL 3 requires `-legacy` for older RC2-40-CBC Tizen Studio .p12 bundles
      return tryOpenSsl(["-legacy"]);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Register default OS PKCS#12 adapter for wgt-signer interop
registerPkcs12Adapter({
  extract: (p12Buf, pw) => extractPkcs12ViaOsNative(p12Buf, pw),
});

// ---------------------------------------------------------------------------
// Multi-TV Certificate Store Manager
// ---------------------------------------------------------------------------

/**
 * Checks whether an X.509 `validTo` date string is expired.
 * @param {string | undefined} validTo
 * @returns {boolean}
 */
function isCertExpired(validTo) {
  if (!validTo) return false;
  const ts = Date.parse(validTo);
  return Number.isFinite(ts) && ts <= Date.now();
}

/**
 * Creates a persistent multi-TV Samsung certificate store manager.
 *
 * @param {{ storeDir?: string }} [options]
 */
export function createCertStore(options = {}) {
  const storeDir = resolveCertStoreDir(options.storeDir);

  const authorKeyPath = path.join(storeDir, AUTHOR_KEY_FILENAME);
  const authorCertPath = path.join(storeDir, AUTHOR_CERT_FILENAME);
  const distKeyPath = path.join(storeDir, DISTRIBUTOR_KEY_FILENAME);
  const distCertPath = path.join(storeDir, DISTRIBUTOR_CERT_FILENAME);
  const metaPath = path.join(storeDir, CERT_METADATA_FILENAME);

  function ensureStoreDir() {
    fs.mkdirSync(storeDir, { recursive: true, mode: 0o700 });
    lockdownPathPermissions(storeDir, true);
  }

  /**
   * @param {string} filePath
   * @param {string} content
   */
  function writeSecretFile(filePath, content) {
    ensureStoreDir();
    fs.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o600 });
    lockdownPathPermissions(filePath, false);
  }

  /** @returns {CertStoreMetadata} */
  function readMetadata() {
    try {
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        if (parsed && typeof parsed === "object") {
          return {
            version: 1,
            author: parsed.author || null,
            distributor: parsed.distributor || null,
            knownDuids: normalizeDuidList(parsed.knownDuids),
          };
        }
      }
    } catch (_err) {}
    return {
      version: 1,
      author: null,
      distributor: null,
      knownDuids: [],
    };
  }

  /** @param {CertStoreMetadata} meta */
  function writeMetadata(meta) {
    ensureStoreDir();
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + "\n", {
      encoding: "utf8",
      mode: 0o600,
    });
    lockdownPathPermissions(metaPath, false);
  }

  function hasAuthorFiles() {
    return fs.existsSync(authorKeyPath) && fs.existsSync(authorCertPath);
  }

  function hasDistributorFiles() {
    return fs.existsSync(distKeyPath) && fs.existsSync(distCertPath);
  }

  /**
   * Returns non-secret certificate store status suitable for the Admin Dashboard.
   */
  function getStatus() {
    const meta = readMetadata();
    const hasAuthor = hasAuthorFiles();
    const hasDistributor = hasDistributorFiles();
    const authorExpired = Boolean(hasAuthor && meta.author && isCertExpired(meta.author.validTo));
    const distributorExpired = Boolean(
      hasDistributor && meta.distributor && isCertExpired(meta.distributor.validTo)
    );

    return {
      storeDir,
      ready: hasAuthor && hasDistributor && !authorExpired && !distributorExpired,
      hasAuthor,
      hasDistributor,
      authorExpired,
      distributorExpired,
      author: hasAuthor ? meta.author : null,
      distributor: hasDistributor ? meta.distributor : null,
      knownDuids: meta.knownDuids,
    };
  }

  /**
   * Loads signing credentials for deploying to a Samsung TV with `duid`.
   *  - Returns `ready` immediately (0 logins) when `duid` is already covered.
   *  - Returns `needs_distributor_duid_update` when Author is ready but `duid` is new,
   *    giving `[...existingDuids, duid]` so the Distributor cert can be re-issued
   *    without ever rotating the permanent Author cert.
   *
   * @param {string} duid
   */
  function getCredentialsForDuid(duid) {
    const cleanDuid = typeof duid === "string" ? duid.trim() : "";
    const status = getStatus();

    if (!status.hasAuthor || !status.hasDistributor) {
      return {
        ok: false,
        status: "missing_certificates",
        knownDuids: status.knownDuids,
        missingDuid: cleanDuid || undefined,
        nextDuids: cleanDuid
          ? normalizeDuidList([...status.knownDuids, cleanDuid])
          : status.knownDuids,
      };
    }

    if (status.authorExpired || status.distributorExpired) {
      return {
        ok: false,
        status: "certificate_expired",
        knownDuids: status.knownDuids,
        missingDuid: cleanDuid || undefined,
        nextDuids: cleanDuid
          ? normalizeDuidList([...status.knownDuids, cleanDuid])
          : status.knownDuids,
      };
    }

    if (cleanDuid && status.knownDuids.length > 0 && !status.knownDuids.includes(cleanDuid)) {
      return {
        ok: false,
        status: "needs_distributor_duid_update",
        missingDuid: cleanDuid,
        knownDuids: status.knownDuids,
        nextDuids: normalizeDuidList([...status.knownDuids, cleanDuid]),
      };
    }

    return {
      ok: true,
      status: "ready",
      knownDuids: status.knownDuids,
      author: {
        key: fs.readFileSync(authorKeyPath, "utf8"),
        certs: fs.readFileSync(authorCertPath, "utf8"),
      },
      distributor: {
        key: fs.readFileSync(distKeyPath, "utf8"),
        certs: fs.readFileSync(distCertPath, "utf8"),
      },
    };
  }

  /**
   * Imports existing Author + Distributor PEM credentials (e.g. from Tizen Studio).
   * Preserves an existing Author keypair if `preserveExistingAuthor: true` and already present.
   *
   * @param {{
   *   authorKeyPem?: string,
   *   authorCertPem?: string,
   *   distributorKeyPem: string,
   *   distributorCertPem: string,
   *   knownDuids?: readonly string[],
   *   preserveExistingAuthor?: boolean,
   *   source?: string,
   * }} input
   */
  function importPemCredentials(input) {
    const source = input.source || "import-pem";
    const meta = readMetadata();

    const shouldKeepAuthor = Boolean(input.preserveExistingAuthor && hasAuthorFiles());
    if (!shouldKeepAuthor) {
      if (!input.authorKeyPem || !input.authorCertPem) {
        if (!hasAuthorFiles()) {
          throw new Error("Author private key and certificate PEM are required for initial setup.");
        }
      } else {
        const validatedAuthor = validatePemKeyCertPair(
          input.authorKeyPem,
          input.authorCertPem,
          source
        );
        writeSecretFile(authorKeyPath, validatedAuthor.keyPem);
        writeSecretFile(authorCertPath, validatedAuthor.certChainPem);
        meta.author = validatedAuthor.summary;
      }
    }

    const validatedDist = validatePemKeyCertPair(
      input.distributorKeyPem,
      input.distributorCertPem,
      source,
      "public"
    );
    writeSecretFile(distKeyPath, validatedDist.keyPem);
    writeSecretFile(distCertPath, validatedDist.certChainPem);
    meta.distributor = validatedDist.summary;

    // Merge DUIDs extracted from the certificate SAN extension + explicitly provided DUIDs
    meta.knownDuids = normalizeDuidList([
      ...meta.knownDuids,
      ...validatedDist.certDuids,
      ...(input.knownDuids || []),
    ]);

    writeMetadata(meta);
    return getStatus();
  }

  /**
   * Imports existing Author + Distributor `.p12` bundles (never persists passwords).
   *
   * @param {{
   *   authorP12?: Buffer,
   *   authorPassword?: string,
   *   distributorP12: Buffer,
   *   distributorPassword: string,
   *   knownDuids?: readonly string[],
   *   preserveExistingAuthor?: boolean,
   *   p12Adapter?: Pkcs12Adapter,
   * }} input
   */
  async function importPkcs12Credentials(input) {
    const adapter = input.p12Adapter;
    const extractor = adapter
      ? (/** @type {Buffer} */ b, /** @type {string} */ p) => adapter.extract(b, p)
      : extractPkcs12ViaOsNative;

    let authorKeyPem;
    let authorCertPem;
    const shouldKeepAuthor = Boolean(input.preserveExistingAuthor && hasAuthorFiles());
    if (!shouldKeepAuthor && input.authorP12 && input.authorP12.length > 0) {
      const a = await extractor(input.authorP12, String(input.authorPassword || ""));
      authorKeyPem = typeof a.key === "string" ? a.key : a.key.toString();
      authorCertPem = Array.isArray(a.certs) ? a.certs.join("\n") : String(a.certs);
    }

    const d = await extractor(input.distributorP12, String(input.distributorPassword || ""));
    const distributorKeyPem = typeof d.key === "string" ? d.key : d.key.toString();
    const distributorCertPem = Array.isArray(d.certs) ? d.certs.join("\n") : String(d.certs);

    return importPemCredentials({
      authorKeyPem,
      authorCertPem,
      distributorKeyPem,
      distributorCertPem,
      knownDuids: input.knownDuids,
      preserveExistingAuthor: shouldKeepAuthor,
      source: "import-p12",
    });
  }

  /**
   * Executes the Samsung Account OAuth + VD CSR issuance flow:
   *  - Reuses the existing permanent Author certificate untouched if already present!
   *  - Generates a fresh Author RSA-2048 keypair + CSR only on first setup.
   *  - Re-issues the Distributor certificate covering `[...existingDuids, ...duids]`.
   *
   * @param {{
   *   accessToken: string,
   *   userId: string,
   *   email?: string,
   *   authorName?: string,
   *   duids?: readonly string[],
   *   authorApiUrl?: string,
   *   distributorApiUrl?: string,
   *   httpsRequest?: typeof https.request,
   * }} input
   */
  async function issueWithSamsungOAuth(input) {
    const accessToken = String(input.accessToken || "").trim();
    const userId = String(input.userId || "").trim();
    if (!accessToken || !userId) {
      throw new Error("Samsung Account OAuth accessToken and userId are required.");
    }

    const meta = readMetadata();
    const mergedDuids = normalizeDuidList([...meta.knownDuids, ...(input.duids || [])]);
    if (mergedDuids.length === 0) {
      throw new Error(
        "At least one Samsung TV DUID is required to issue a Tizen Distributor certificate."
      );
    }

    // 1. Preserve existing Author cert permanently so TVs perform clean in-place upgrades!
    if (!hasAuthorFiles()) {
      const authorCsr = buildPkcs10CsrPem({
        commonName: input.authorName || "VoidLink Author",
        organization: "VoidLink",
        email: input.email,
      });
      const issuedAuthor = await requestSamsungVdCertificate({
        role: "author",
        accessToken,
        userId,
        email: input.email,
        csrPem: authorCsr.csrPem,
        endpointUrl: input.authorApiUrl,
        httpsRequest: input.httpsRequest,
      });
      const validatedAuthor = validatePemKeyCertPair(
        authorCsr.privateKeyPem,
        issuedAuthor.certChainPem,
        "samsung-oauth"
      );
      writeSecretFile(authorKeyPath, validatedAuthor.keyPem);
      writeSecretFile(authorCertPath, validatedAuthor.certChainPem);
      meta.author = validatedAuthor.summary;
    }

    // 2. Always issue/update Distributor cert covering all known + newly requested DUIDs
    const distCsr = buildPkcs10CsrPem({
      commonName: "Tizen VD Public Distributor",
      organization: "VoidLink",
      email: input.email,
      duids: mergedDuids,
    });
    const issuedDist = await requestSamsungVdCertificate({
      role: "distributor",
      accessToken,
      userId,
      email: input.email,
      csrPem: distCsr.csrPem,
      privilegeLevel: "public",
      duids: mergedDuids,
      endpointUrl: input.distributorApiUrl,
      httpsRequest: input.httpsRequest,
    });
    const validatedDist = validatePemKeyCertPair(
      distCsr.privateKeyPem,
      issuedDist.certChainPem,
      "samsung-oauth",
      "public"
    );
    writeSecretFile(distKeyPath, validatedDist.keyPem);
    writeSecretFile(distCertPath, validatedDist.certChainPem);
    meta.distributor = validatedDist.summary;
    meta.knownDuids = normalizeDuidList([...mergedDuids, ...validatedDist.certDuids]);

    writeMetadata(meta);
    return getStatus();
  }

  return {
    storeDir,
    getStatus,
    getCredentialsForDuid,
    importPemCredentials,
    importPkcs12Credentials,
    issueWithSamsungOAuth,
  };
}
