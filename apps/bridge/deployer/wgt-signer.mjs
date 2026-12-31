/**
 * Pure-Node In-Memory `.wgt` ZIP Reader/Writer, `bootstrap-host.json` Injector,
 * and Tizen-Compliant W3C XML-DSig Signer (`author-signature.xml` + `signature1.xml`).
 *
 * Uses ONLY built-in `node:crypto` and `node:zlib` (zero external npm deps).
 * NEVER logs private keys, PKCS#12 passwords, or `apiToken` payloads.
 */

import crypto from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

/** @typedef {import("@voidlink/core").BootstrapHostPayload} BootstrapHostPayload */

export const BOOTSTRAP_HOST_FILENAME = "bootstrap-host.json";
export const AUTHOR_SIGNATURE_FILENAME = "author-signature.xml";
export const DISTRIBUTOR_SIGNATURE_FILENAME = "signature1.xml";

const XMLDSIG_NS = "http://www.w3.org/2000/09/xmldsig#";
const XMLDSIG_PROPERTIES_NS = "http://www.w3.org/2009/xmldsig-properties";
const EXC_C14N_URI = "http://www.w3.org/2001/10/xml-exc-c14n#";
const C14N11_URI = "http://www.w3.org/2006/12/xml-c14n11";
const RSA_SHA512_URI = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512";
const SHA512_URI = "http://www.w3.org/2001/04/xmlenc#sha512";
const RSA_SHA256_URI = "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256";
const SHA256_URI = "http://www.w3.org/2001/04/xmlenc#sha256";
const WIDGET_PROFILE_URI = "http://www.w3.org/ns/widgets-digsig#profile";
const ROLE_AUTHOR_URI = "http://www.w3.org/ns/widgets-digsig#role-author";
const ROLE_DISTRIBUTOR_URI = "http://www.w3.org/ns/widgets-digsig#role-distributor";

const SIGNATURE_FILE_RE = /(?:^|\/)(?:author-signature\.xml|signature\d*\.xml)$/i;

/**
 * @typedef {{
 *   key: string | Buffer | crypto.KeyObject,
 *   certs: string | readonly string[],
 * }} PemCredentialSet
 *
 * @typedef {{
 *   extract: (p12Buffer: Buffer, password: string) => PemCredentialSet | Promise<PemCredentialSet>,
 * }} Pkcs12Adapter
 *
 * @typedef {PemCredentialSet | {
 *   p12: Buffer,
 *   password: string,
 *   adapter?: Pkcs12Adapter,
 * }} SignerCredentialInput
 */

/** @type {Pkcs12Adapter | null} */
let defaultPkcs12Adapter = null;

/**
 * Registers a PKCS#12 (`.p12`) extraction adapter (used by Issue #22's cert store).
 * @param {Pkcs12Adapter | null} adapter
 */
export function registerPkcs12Adapter(adapter) {
  defaultPkcs12Adapter = adapter;
}

/**
 * Extracts PEM `{ key, certs }` credentials from a `.p12` buffer using an explicit
 * or registered PKCS#12 adapter.
 *
 * @param {Buffer} p12Buffer
 * @param {string} password
 * @param {Pkcs12Adapter} [adapter]
 * @returns {Promise<PemCredentialSet>}
 */
export async function extractPkcs12Credentials(p12Buffer, password, adapter) {
  const activeAdapter = adapter || defaultPkcs12Adapter;
  if (!activeAdapter || typeof activeAdapter.extract !== "function") {
    /** @type {Error & { code?: string }} */
    const err = new Error(
      "No PKCS#12 (.p12) extraction adapter is registered. Supply PEM { key, certs } credentials or register a PKCS#12 adapter."
    );
    err.code = "PKCS12_EXTRACTOR_UNAVAILABLE";
    throw err;
  }
  return activeAdapter.extract(p12Buffer, password);
}

// ---------------------------------------------------------------------------
// Pure-Node Spec-Compliant PKZIP Reader & Writer (CRC32 + DEFLATE/STORE)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** @param {Buffer} buf */
export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** @param {Date} date */
function toDosDateTime(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const dosTime =
    (date.getUTCHours() << 11) |
    (date.getUTCMinutes() << 5) |
    Math.floor(date.getUTCSeconds() / 2);
  return { dosTime: dosTime & 0xffff, dosDate: dosDate & 0xffff };
}

/**
 * Normalizes and validates a POSIX ZIP entry path (guards against Zip Slip).
 * @param {string} rawName
 * @returns {string}
 */
function normalizeZipEntryName(rawName) {
  const name = String(rawName || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!name || name === "." || name === ".." || name.startsWith("../") || name.includes("/../")) {
    throw new Error(`Unsafe ZIP entry path: "${rawName}"`);
  }
  return name;
}

/**
 * Reads all file entries from a PKZIP `.wgt` Buffer in memory, verifying CRC32
 * checksums and supporting both STORED (0) and DEFLATED (8) entries.
 *
 * @param {Buffer} zipBuffer
 * @returns {Array<{ name: string, data: Buffer }>}
 */
export function readZipEntries(zipBuffer) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new Error("Invalid ZIP/.wgt buffer: too short.");
  }

  // Locate End of Central Directory record (0x06054b50) scanning backwards.
  const minEocdPos = Math.max(0, zipBuffer.length - 22 - 65535);
  let eocdOffset = -1;
  for (let pos = zipBuffer.length - 22; pos >= minEocdPos; pos -= 1) {
    if (zipBuffer.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = zipBuffer.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === zipBuffer.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP/.wgt buffer: End of Central Directory record not found.");
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("Invalid ZIP/.wgt buffer: Central Directory bounds out of range.");
  }

  /** @type {Array<{ name: string, data: Buffer }>} */
  const entries = [];
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (ptr + 46 > cdOffset + cdSize || zipBuffer.readUInt32LE(ptr) !== 0x02014b50) {
      throw new Error(`Invalid ZIP/.wgt Central Directory header at entry ${i}.`);
    }

    const compressionMethod = zipBuffer.readUInt16LE(ptr + 10);
    const expectedCrc = zipBuffer.readUInt32LE(ptr + 16);
    const compressedSize = zipBuffer.readUInt32LE(ptr + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(ptr + 24);
    const nameLen = zipBuffer.readUInt16LE(ptr + 28);
    const extraLen = zipBuffer.readUInt16LE(ptr + 30);
    const commentLen = zipBuffer.readUInt16LE(ptr + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(ptr + 42);

    const rawName = zipBuffer.subarray(ptr + 46, ptr + 46 + nameLen).toString("utf8");
    ptr += 46 + nameLen + extraLen + commentLen;

    // Skip explicit directory entries
    if (rawName.endsWith("/")) {
      continue;
    }

    const name = normalizeZipEntryName(rawName);
    if (
      localHeaderOffset + 30 > zipBuffer.length ||
      zipBuffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error(`Invalid ZIP/.wgt local file header for "${name}".`);
    }
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuffer.length) {
      throw new Error(`Truncated ZIP/.wgt payload for "${name}".`);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let data;
    if (compressionMethod === 0) {
      data = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      data = inflateRawSync(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for "${name}".`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(
        `ZIP size mismatch for "${name}": expected ${uncompressedSize}, got ${data.length}.`
      );
    }
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(
        `ZIP CRC32 mismatch for "${name}": expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}.`
      );
    }

    entries.push({ name, data });
  }

  return entries;
}

/**
 * Writes a deterministic PKZIP 2.0 `.wgt` Buffer from `{ name, data, mtime? }` entries
 * with Unix `0644` permissions, UTF-8 filenames, and accurate CRC32/offsets.
 *
 * @param {Array<{ name: string, data: Buffer, mtime?: Date }>} entries
 * @returns {Buffer}
 */
export function writeZipEntries(entries) {
  /** @type {Buffer[]} */
  const localParts = [];
  /** @type {Buffer[]} */
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const normalizedName = normalizeZipEntryName(entry.name);
    const nameBuf = Buffer.from(normalizedName, "utf8");
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const deflated = deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const compressedData = useDeflate ? deflated : rawData;
    const compressionMethod = useDeflate ? 8 : 0;
    const checksum = crc32(rawData);
    const { dosTime, dosDate } = toDosDateTime(entry.mtime || new Date("2026-01-01T00:00:00Z"));
    const gpFlags = 0x0800; // UTF-8 filename flag

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(gpFlags, 6);
    localHeader.writeUInt16LE(compressionMethod, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressedData);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Unix + PKZIP 2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(gpFlags, 8);
    centralHeader.writeUInt16LE(compressionMethod, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // -rw-r--r--
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

// ---------------------------------------------------------------------------
// Zero-Dep Bootstrap Payload Validation (mirrors @voidlink/core)
// ---------------------------------------------------------------------------

/**
 * Validates and normalizes `bootstrap-host.json` without logging secrets.
 * @param {unknown} raw
 * @returns {BootstrapHostPayload}
 */
function validateBootstrapHostStrict(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid bootstrapHost payload: expected an object.");
  }
  const obj = /** @type {Record<string, any>} */ (raw);
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const name = typeof obj.name === "string" ? obj.name.trim().slice(0, 96) : "";
  const baseUrl =
    typeof obj.baseUrl === "string" ? obj.baseUrl.trim().replace(/\/+$/, "") : "";
  const version = obj.version === undefined ? 1 : obj.version;
  const backend = obj.backend === undefined ? "vibepollo_native" : obj.backend;

  if (version !== 1 || backend !== "vibepollo_native") {
    throw new Error("Invalid bootstrapHost payload: version must be 1 and backend must be 'vibepollo_native'.");
  }
  if (!id || !name || !/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(baseUrl)) {
    throw new Error("Invalid bootstrapHost payload: requires non-empty id, name, and http(s) baseUrl.");
  }

  /** @type {BootstrapHostPayload} */
  const normalized = {
    version: 1,
    id,
    name,
    backend: "vibepollo_native",
    baseUrl,
  };
  if (typeof obj.apiToken === "string" && obj.apiToken.trim()) {
    normalized.apiToken = obj.apiToken.trim();
  }
  normalized.createdAt =
    typeof obj.createdAt === "string" && obj.createdAt.trim()
      ? obj.createdAt.trim()
      : new Date().toISOString();

  return normalized;
}

// ---------------------------------------------------------------------------
// W3C XML-DSig (Tizen Widget Signing: RSA-SHA512 + Exclusive C14N + SHA-512)
// ---------------------------------------------------------------------------

/** @param {string} str */
function xmlEscapeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");
}

/**
 * Percent-encodes a relative POSIX widget entry path for `<Reference URI="...">`
 * using `encodeURIComponent` so `/` becomes `%2F` (matching Samsung Tizen's signer).
 * @param {string} posixPath
 */
function encodeWidgetReferenceUri(posixPath) {
  return encodeURIComponent(posixPath);
}

/**
 * Wraps Base64 text at `lineLength` characters per line using `\n`.
 * @param {string} b64
 * @param {number} [lineLength]
 */
function wrapBase64(b64, lineLength = 76) {
  const clean = String(b64 || "").replace(/\s+/g, "");
  const chunks = clean.match(new RegExp(`.{1,${lineLength}}`, "g"));
  return chunks ? chunks.join("\n") : "";
}

/**
 * @param {Buffer | string} input
 * @param {"sha512" | "sha256"} [algorithm]
 */
function hashBase64(input, algorithm = "sha512") {
  return crypto.createHash(algorithm).update(input).digest("base64");
}

/**
 * Extracts raw Base64 DER certificate blocks from a PEM string or array of PEM strings.
 * @param {string | readonly string[]} certs
 * @returns {string[]}
 */
export function extractPemCertBodies(certs) {
  const inputs = Array.isArray(certs) ? certs : [certs];
  /** @type {string[]} */
  const bodies = [];
  const blockRe = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/g;

  for (const item of inputs) {
    if (typeof item !== "string") continue;
    let match;
    let matchedAny = false;
    while ((match = blockRe.exec(item)) !== null) {
      matchedAny = true;
      const b64 = match[1].replace(/\s+/g, "");
      if (b64) bodies.push(b64);
    }
    if (!matchedAny) {
      const cleaned = item.replace(/\s+/g, "");
      if (/^[A-Za-z0-9+/=]+$/.test(cleaned) && cleaned.length > 64) {
        bodies.push(cleaned);
      }
    }
  }

  if (bodies.length === 0) {
    throw new Error("No valid X.509 certificate found in credentials.");
  }
  return bodies;
}

/**
 * @param {SignerCredentialInput} cred
 * @returns {Promise<PemCredentialSet>}
 */
async function resolveCredentialSet(cred) {
  if (!cred || typeof cred !== "object") {
    throw new Error("Missing signing credentials.");
  }
  if ("p12" in cred && Buffer.isBuffer(cred.p12)) {
    return extractPkcs12Credentials(cred.p12, cred.password, cred.adapter);
  }
  return /** @type {PemCredentialSet} */ (cred);
}

/**
 * Generates a Tizen-compliant W3C XML-DSig document (`author-signature.xml` or `signature1.xml`)
 * matching Samsung Tizen's exact wire format:
 *  - No `<?xml ...?>` prolog
 *  - Exclusive C14N (`http://www.w3.org/2001/10/xml-exc-c14n#`) on `<CanonicalizationMethod>`
 *  - `rsa-sha512` (`http://www.w3.org/2001/04/xmldsig-more#rsa-sha512`) on `<SignatureMethod>`
 *  - `sha512` (`http://www.w3.org/2001/04/xmlenc#sha512`) on all `<DigestMethod>` tags
 *  - C14N 1.1 (`http://www.w3.org/2006/12/xml-c14n11`) only on the `#prop` `<Transform>`
 *  - `%2F`-encoded relative paths via `encodeURIComponent`
 *  - 76-char line-wrapped Base64 on `<DigestValue>`, `<SignatureValue>`, and `<X509Certificate>`
 *
 * @param {{
 *   role: "author" | "distributor",
 *   entries: ReadonlyArray<{ name: string, data: Buffer }>,
 *   credentials: PemCredentialSet,
 *   identifier?: string,
 * }} params
 * @returns {string}
 */
export function buildW3cWidgetSignatureXml(params) {
  const isAuthor = params.role === "author";
  const signatureId = isAuthor ? "AuthorSignature" : "DistributorSignature";
  const roleUri = isAuthor ? ROLE_AUTHOR_URI : ROLE_DISTRIBUTOR_URI;
  const identifier = params.identifier ? xmlEscapeAttr(params.identifier) : "";

  const certBodies = extractPemCertBodies(params.credentials.certs);

  // 1. Canonical `<Object Id="prop">` with `xmlns:dsp` hoisted onto `<SignatureProperties>`
  const propInner =
    `<SignatureProperties xmlns:dsp="${XMLDSIG_PROPERTIES_NS}">` +
    `<SignatureProperty Id="profile" Target="#${signatureId}">` +
    `<dsp:Profile URI="${WIDGET_PROFILE_URI}"></dsp:Profile>` +
    `</SignatureProperty>` +
    `<SignatureProperty Id="role" Target="#${signatureId}">` +
    `<dsp:Role URI="${roleUri}"></dsp:Role>` +
    `</SignatureProperty>` +
    `<SignatureProperty Id="identifier" Target="#${signatureId}">` +
    `<dsp:Identifier>${identifier}</dsp:Identifier>` +
    `</SignatureProperty>` +
    `</SignatureProperties>`;

  const canonicalObjectXml =
    `<Object xmlns="${XMLDSIG_NS}" Id="prop">${propInner}</Object>`;
  const propDigest = wrapBase64(hashBase64(Buffer.from(canonicalObjectXml, "utf8"), "sha512"));

  // 2. Build `<Reference>` elements sorted deterministically by entry path + `#prop`
  const sortedEntries = [...params.entries].sort((a, b) => a.name.localeCompare(b.name));
  /** @type {string[]} */
  const refXmlParts = [];
  for (const entry of sortedEntries) {
    const uri = encodeWidgetReferenceUri(entry.name);
    const digest = wrapBase64(hashBase64(entry.data, "sha512"));
    refXmlParts.push(
      `<Reference URI="${xmlEscapeAttr(uri)}">\n` +
        `<DigestMethod Algorithm="${SHA512_URI}"></DigestMethod>\n` +
        `<DigestValue>${digest}</DigestValue>\n` +
        `</Reference>`
    );
  }
  refXmlParts.push(
    `<Reference URI="#prop">\n` +
      `<Transforms>\n<Transform Algorithm="${C14N11_URI}"></Transform>\n</Transforms>\n` +
      `<DigestMethod Algorithm="${SHA512_URI}"></DigestMethod>\n` +
      `<DigestValue>${propDigest}</DigestValue>\n` +
      `</Reference>`
  );

  // 3. Canonical `<SignedInfo>` preserving exact `\n` newlines (Exclusive C14N)
  const signedInfoInner =
    `\n<CanonicalizationMethod Algorithm="${EXC_C14N_URI}"></CanonicalizationMethod>\n` +
    `<SignatureMethod Algorithm="${RSA_SHA512_URI}"></SignatureMethod>\n` +
    refXmlParts.join("\n") +
    `\n`;
  const canonicalSignedInfoXml =
    `<SignedInfo xmlns="${XMLDSIG_NS}">${signedInfoInner}</SignedInfo>`;

  // 4. Compute RSA-SHA512 signature over canonical `<SignedInfo>` UTF-8 bytes
  const signer = crypto.createSign("RSA-SHA512");
  signer.update(Buffer.from(canonicalSignedInfoXml, "utf8"));
  signer.end();
  const signatureValue = wrapBase64(signer.sign(params.credentials.key, "base64"));

  const x509Xml = certBodies
    .map((body) => `<X509Certificate>\n${wrapBase64(body)}\n</X509Certificate>`)
    .join("\n");

  return (
    `<Signature xmlns="${XMLDSIG_NS}" Id="${signatureId}">\n` +
    `<SignedInfo>${signedInfoInner}</SignedInfo>\n` +
    `<SignatureValue>\n${signatureValue}\n</SignatureValue>\n` +
    `<KeyInfo>\n<X509Data>\n${x509Xml}\n</X509Data>\n</KeyInfo>\n` +
    `<Object Id="prop">${propInner}</Object>\n` +
    `</Signature>\n`
  );
}

/**
 * Reads an unsigned `VoidLinkTizen.wgt`, strips any stale signature XMLs,
 * optionally injects `bootstrap-host.json`, generates compliant W3C XML-DSig
 * `author-signature.xml` + `signature1.xml`, and emits a valid signed `.wgt` Buffer.
 *
 * @param {Buffer} unsignedWgtBuffer
 * @param {{
 *   author: SignerCredentialInput,
 *   distributor: SignerCredentialInput,
 *   bootstrapHost?: BootstrapHostPayload | null,
 *   mtime?: Date,
 * }} options
 * @returns {Promise<{
 *   signedWgt: Buffer,
 *   entryNames: string[],
 *   injectedBootstrap: boolean,
 * }>}
 */
export async function signWgtBuffer(unsignedWgtBuffer, options) {
  const [authorCreds, distributorCreds] = await Promise.all([
    resolveCredentialSet(options.author),
    resolveCredentialSet(options.distributor),
  ]);

  // 1. Read unsigned entries and strip any stale author-signature.xml / signature*.xml
  const rawEntries = readZipEntries(unsignedWgtBuffer);
  /** @type {Map<string, Buffer>} */
  const contentMap = new Map();
  for (const entry of rawEntries) {
    if (SIGNATURE_FILE_RE.test(entry.name)) {
      continue;
    }
    contentMap.set(entry.name, entry.data);
  }

  for (const requiredRoot of ["config.xml", "index.html", "icon.png"]) {
    if (!contentMap.has(requiredRoot)) {
      throw new Error(
        `Unsigned .wgt is missing required root file "${requiredRoot}" at archive root.`
      );
    }
  }

  // 2. Optionally inject validated `bootstrap-host.json` (UTF-8, never logged)
  let injectedBootstrap = false;
  if (options.bootstrapHost) {
    const validated = validateBootstrapHostStrict(options.bootstrapHost);
    const jsonBuf = Buffer.from(JSON.stringify(validated, null, 2) + "\n", "utf8");
    contentMap.set(BOOTSTRAP_HOST_FILENAME, jsonBuf);
    injectedBootstrap = true;
  }

  const contentEntries = Array.from(contentMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, data]) => ({ name, data }));

  // 3. Author signature over all widget content files (including bootstrap-host.json if present)
  const authorXml = buildW3cWidgetSignatureXml({
    role: "author",
    entries: contentEntries,
    credentials: authorCreds,
  });
  const authorSigEntry = {
    name: AUTHOR_SIGNATURE_FILENAME,
    data: Buffer.from(authorXml, "utf8"),
  };

  // 4. Distributor signature over all widget content files PLUS author-signature.xml
  const distributorXml = buildW3cWidgetSignatureXml({
    role: "distributor",
    entries: [...contentEntries, authorSigEntry],
    credentials: distributorCreds,
  });
  const distributorSigEntry = {
    name: DISTRIBUTOR_SIGNATURE_FILENAME,
    data: Buffer.from(distributorXml, "utf8"),
  };

  const mtime = options.mtime || new Date();
  const finalEntries = [...contentEntries, authorSigEntry, distributorSigEntry].map((e) => ({
    name: e.name,
    data: e.data,
    mtime,
  }));

  const signedWgt = writeZipEntries(finalEntries);
  return {
    signedWgt,
    entryNames: finalEntries.map((e) => e.name),
    injectedBootstrap,
  };
}

/**
 * Cryptographically verifies a signed `.wgt` Buffer:
 *  - Verifies ZIP integrity & root layout (`config.xml`, `index.html`, `icon.png`)
 *  - Verifies `author-signature.xml` file SHA-512 (or SHA-256) digests, `#prop` digest, and RSA signature
 *  - Verifies `signature1.xml` includes `author-signature.xml`, all content file digests,
 *    `#prop` digest, and RSA signature
 *
 * @param {Buffer} signedWgtBuffer
 * @returns {{
 *   valid: boolean,
 *   authorVerified: boolean,
 *   distributorVerified: boolean,
 *   entryNames: string[],
 *   hasBootstrapHost: boolean,
 *   errors: string[],
 * }}
 */
export function verifyWgtSignatures(signedWgtBuffer) {
  /** @type {string[]} */
  const errors = [];
  const entries = readZipEntries(signedWgtBuffer);
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  const entryNames = entries.map((e) => e.name);

  for (const requiredRoot of ["config.xml", "index.html", "icon.png"]) {
    if (!byName.has(requiredRoot)) {
      errors.push(`Missing required root file "${requiredRoot}"`);
    }
  }

  /**
   * @param {string} sigFileName
   * @param {string[]} expectedRefs
   * @returns {boolean}
   */
  const verifySingleSig = (sigFileName, expectedRefs) => {
    const rawBuf = byName.get(sigFileName);
    if (!rawBuf) {
      errors.push(`Missing ${sigFileName}`);
      return false;
    }
    const xml = rawBuf.toString("utf8");
    const signedInfoMatch = xml.match(/<SignedInfo>([\s\S]*?)<\/SignedInfo>/);
    const sigValMatch = xml.match(/<SignatureValue>([\s\S]*?)<\/SignatureValue>/);
    const certMatch = xml.match(/<X509Certificate>([\s\S]*?)<\/X509Certificate>/);
    const objMatch = xml.match(/<Object Id="prop">([\s\S]*?)<\/Object>/);

    if (!signedInfoMatch || !sigValMatch || !certMatch || !objMatch) {
      errors.push(`${sigFileName} is missing required XML-DSig elements`);
      return false;
    }

    const signedInfoInner = signedInfoMatch[1];
    const sigValB64 = sigValMatch[1].replace(/\s+/g, "");
    const leafCertB64 = certMatch[1].replace(/\s+/g, "");

    const sigMethodMatch = signedInfoInner.match(/<SignatureMethod\s+Algorithm="([^"]+)"/);
    const sigMethodUri = sigMethodMatch ? sigMethodMatch[1] : "";
    const verifyAlg =
      sigMethodUri === RSA_SHA512_URI
        ? "RSA-SHA512"
        : sigMethodUri === RSA_SHA256_URI
          ? "RSA-SHA256"
          : null;
    if (!verifyAlg) {
      errors.push(`${sigFileName}: unsupported SignatureMethod "${sigMethodUri}"`);
      return false;
    }

    // Parse all `<Reference URI="...">...<DigestMethod Algorithm="..."/>...<DigestValue>...</DigestValue></Reference>`
    /** @type {Map<string, { digest: string, hashAlg: "sha512" | "sha256" | null }>} */
    const refDigests = new Map();
    const refRe =
      /<Reference URI="([^"]+)">([\s\S]*?)<\/Reference>/g;
    let m;
    while ((m = refRe.exec(signedInfoInner)) !== null) {
      const refUri = m[1];
      const refBody = m[2];
      const dmMatch = refBody.match(/<DigestMethod\s+Algorithm="([^"]+)"/);
      const dvMatch = refBody.match(/<DigestValue>([\s\S]*?)<\/DigestValue>/);
      if (!dmMatch || !dvMatch) continue;
      const hashAlg =
        dmMatch[1] === SHA512_URI
          ? "sha512"
          : dmMatch[1] === SHA256_URI
            ? "sha256"
            : null;
      refDigests.set(refUri, {
        digest: dvMatch[1].replace(/\s+/g, ""),
        hashAlg,
      });
    }

    const propRef = refDigests.get("#prop");
    if (!propRef || !propRef.hashAlg) {
      errors.push(`${sigFileName}: missing or unsupported #prop Reference`);
      return false;
    }
    const canonicalObj = `<Object xmlns="${XMLDSIG_NS}" Id="prop">${objMatch[1]}</Object>`;
    const expectedPropDigest = hashBase64(Buffer.from(canonicalObj, "utf8"), propRef.hashAlg);
    if (propRef.digest !== expectedPropDigest) {
      errors.push(`${sigFileName}: #prop digest mismatch`);
      return false;
    }

    for (const fileName of expectedRefs) {
      const encodedUri = encodeWidgetReferenceUri(fileName);
      const recorded = refDigests.get(encodedUri);
      const fileData = byName.get(fileName);
      if (!recorded || !recorded.hashAlg || !fileData) {
        errors.push(`${sigFileName}: missing Reference for "${fileName}"`);
        return false;
      }
      const actualDigest = hashBase64(fileData, recorded.hashAlg);
      if (recorded.digest !== actualDigest) {
        errors.push(`${sigFileName}: ${recorded.hashAlg.toUpperCase()} digest mismatch for "${fileName}"`);
        return false;
      }
    }

    const pemCert =
      "-----BEGIN CERTIFICATE-----\n" +
      (leafCertB64.match(/.{1,64}/g) || [leafCertB64]).join("\n") +
      "\n-----END CERTIFICATE-----\n";
    const x509 = new crypto.X509Certificate(pemCert);
    const canonicalSignedInfo = `<SignedInfo xmlns="${XMLDSIG_NS}">${signedInfoInner}</SignedInfo>`;
    const verifier = crypto.createVerify(verifyAlg);
    verifier.update(Buffer.from(canonicalSignedInfo, "utf8"));
    verifier.end();
    const ok = verifier.verify(x509.publicKey, Buffer.from(sigValB64, "base64"));
    if (!ok) {
      errors.push(`${sigFileName}: ${verifyAlg} signature verification failed`);
      return false;
    }
    return true;
  };

  const contentNames = entryNames.filter((n) => !SIGNATURE_FILE_RE.test(n));
  const authorVerified = verifySingleSig(AUTHOR_SIGNATURE_FILENAME, contentNames);
  const distributorVerified = verifySingleSig(DISTRIBUTOR_SIGNATURE_FILENAME, [
    ...contentNames,
    AUTHOR_SIGNATURE_FILENAME,
  ]);

  return {
    valid: errors.length === 0 && authorVerified && distributorVerified,
    authorVerified,
    distributorVerified,
    entryNames,
    hasBootstrapHost: byName.has(BOOTSTRAP_HOST_FILENAME),
    errors,
  };
}
