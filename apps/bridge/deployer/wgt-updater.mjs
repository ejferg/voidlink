/**
 * Zero-Dependency Verified GitHub Releases `.wgt` Update Checker & Downloader.
 *
 * Uses ONLY built-in Node.js modules (`node:crypto`, `node:fs`, `node:https`, `node:path`).
 *
 * Security Guarantees:
 *  - Strictly enforces HTTPS with full TLS certificate verification (`rejectUnauthorized: true`).
 *  - Follows redirects ONLY to trusted GitHub hostnames (`github.com`, `api.github.com`,
 *    `*.githubusercontent.com`).
 *  - Verifies downloaded `CynthiaTizen.wgt` SHA-256 hash against `SHA256SUMS.txt` (or
 *    GitHub release asset SHA-256 digest) AND validates PKZIP root structure (`config.xml`,
 *    `index.html`, zero path traversal) BEFORE atomically writing to disk.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import {
  WGT_FILENAME,
  WGT_SHA256_FILENAME,
  compareSemver,
  inspectWgtMetadata,
  resolveWgtCacheDir,
} from "./wgt-resolver.mjs";

export const GITHUB_LATEST_RELEASE_URL =
  "https://api.github.com/repos/cynthia-play/cynthia/releases/latest";

const TRUSTED_GITHUB_HOST_RE =
  /^(?:api\.github\.com|github\.com|(?:[a-z0-9-]+\.)?githubusercontent\.com)$/i;

const MAX_JSON_BYTES = 1 * 1024 * 1024;
const MAX_WGT_BYTES = 25 * 1024 * 1024;

/**
 * Validates that a URL uses strict `https:` and resolves to a trusted GitHub hostname.
 * @param {string} rawUrl
 * @returns {URL}
 */
export function assertTrustedGitHubHttpsUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch (_err) {
    /** @type {Error & { code?: string }} */
    const err = new Error(`Invalid release download URL: "${rawUrl}"`);
    err.code = "UNTRUSTED_URL";
    throw err;
  }
  if (parsed.protocol !== "https:" || !TRUSTED_GITHUB_HOST_RE.test(parsed.hostname)) {
    /** @type {Error & { code?: string }} */
    const err = new Error(
      `Refusing to fetch untrusted or non-HTTPS URL (${parsed.protocol}//${parsed.hostname}).`
    );
    err.code = "UNTRUSTED_URL";
    throw err;
  }
  return parsed;
}

/**
 * Parses a standard `SHA256SUMS.txt` file and returns the expected 64-hex lowercase
 * SHA-256 digest for `targetFilename` (default `CynthiaTizen.wgt`), or `null`.
 *
 * @param {string} text
 * @param {string} [targetFilename]
 * @returns {string | null}
 */
export function parseSha256SumsText(text, targetFilename = WGT_FILENAME) {
  const lines = String(text || "").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const hash = match[1].toLowerCase();
    const filePart = match[2].trim().replace(/^\.\//, "");
    if (filePart === targetFilename || filePart.endsWith(`/${targetFilename}`)) {
      return hash;
    }
  }
  return null;
}

/**
 * Performs a strict-TLS HTTPS GET request with bounded size and trusted-host redirect following.
 *
 * @param {string} urlStr
 * @param {{
 *   httpsRequest?: typeof https.request,
 *   timeoutMs?: number,
 *   maxBytes?: number,
 *   maxRedirects?: number,
 *   accept?: string,
 * }} [options]
 * @returns {Promise<Buffer>}
 */
export function fetchTrustedGitHubBuffer(urlStr, options = {}) {
  const requestFn = options.httpsRequest || https.request;
  const timeoutMs = Math.max(1000, Number(options.timeoutMs) || 12000);
  const maxBytes = Math.max(1024, Number(options.maxBytes) || MAX_JSON_BYTES);
  const maxRedirects =
    typeof options.maxRedirects === "number" ? options.maxRedirects : 5;
  const accept = options.accept || "*/*";

  /**
   * @param {string} currentUrl
   * @param {number} redirectsLeft
   * @returns {Promise<Buffer>}
   */
  function attempt(currentUrl, redirectsLeft) {
    return new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = assertTrustedGitHubHttpsUrl(currentUrl);
      } catch (err) {
        reject(err);
        return;
      }

      let settled = false;
      /** @param {Buffer} buf */
      const finishOk = (buf) => {
        if (settled) return;
        settled = true;
        resolve(buf);
      };
      /** @param {unknown} err */
      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      const req = requestFn(
        {
          hostname: parsed.hostname,
          port: Number(parsed.port) || 443,
          path: parsed.pathname + parsed.search,
          method: "GET",
          agent: false,
          timeout: timeoutMs,
          rejectUnauthorized: true,
          headers: {
            "User-Agent": "Cynthia-Bridge",
            Accept: accept,
            Connection: "close",
          },
        },
        (res) => {
          const status = res.statusCode || 502;
          const location =
            res.headers && typeof res.headers.location === "string"
              ? res.headers.location
              : "";

          if (
            (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) &&
            location
          ) {
            if (typeof res.resume === "function") res.resume();
            if (typeof req.destroy === "function") {
              try {
                req.destroy();
              } catch (_err) {}
            }
            if (redirectsLeft <= 0) {
              finishErr(new Error("Too many redirects while fetching GitHub release asset."));
              return;
            }
            let nextUrl;
            try {
              nextUrl = new URL(location, parsed).toString();
            } catch (urlErr) {
              finishErr(urlErr);
              return;
            }
            attempt(nextUrl, redirectsLeft - 1).then(finishOk, finishErr);
            return;
          }

          if (status < 200 || status >= 300) {
            if (typeof res.resume === "function") res.resume();
            finishErr(
              new Error(`GitHub returned HTTP ${status} for ${parsed.hostname}${parsed.pathname}.`)
            );
            return;
          }

          /** @type {Buffer[]} */
          const chunks = [];
          let total = 0;
          res.on("data", (chunk) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buf.length;
            if (total > maxBytes) {
              const limitErr = new Error(`Downloaded asset exceeded safety limit (${maxBytes} bytes).`);
              if (typeof req.destroy === "function") req.destroy(limitErr);
              finishErr(limitErr);
              return;
            }
            chunks.push(buf);
          });
          res.on("end", () => finishOk(Buffer.concat(chunks)));
          res.on("error", finishErr);
        }
      );

      req.on("timeout", () => {
        const toErr = new Error("Timed out contacting GitHub Releases.");
        if (typeof req.destroy === "function") req.destroy(toErr);
        finishErr(toErr);
      });
      req.on("error", finishErr);
      req.end();
    });
  }

  return attempt(urlStr, maxRedirects);
}

/**
 * Checks GitHub Releases (`cynthia-play/cynthia/releases/latest`) for a newer unsigned
 * `CynthiaTizen.wgt` package and returns release metadata + asset URLs.
 *
 * @param {{
 *   currentVersion?: string | null,
 *   releaseApiUrl?: string,
 *   httpsRequest?: typeof https.request,
 *   timeoutMs?: number,
 * }} [options]
 */
export async function checkLatestWgtRelease(options = {}) {
  const apiUrl = options.releaseApiUrl || GITHUB_LATEST_RELEASE_URL;
  const rawBuf = await fetchTrustedGitHubBuffer(apiUrl, {
    httpsRequest: options.httpsRequest,
    timeoutMs: options.timeoutMs || 10000,
    maxBytes: MAX_JSON_BYTES,
    accept: "application/vnd.github+json",
  });

  /** @type {any} */
  let release;
  try {
    release = JSON.parse(rawBuf.toString("utf8"));
  } catch (_err) {
    throw new Error("GitHub Releases returned invalid JSON.");
  }

  const tagName = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  const latestVersion = tagName.replace(/^[vV]/, "").split(/[-+]/)[0] || "0.0.0";
  const assets = Array.isArray(release.assets) ? release.assets : [];

  const wgtAsset = assets.find(
    (/** @type {any} */ a) => a && typeof a.name === "string" && a.name === WGT_FILENAME
  );
  const sumsAsset = assets.find(
    (/** @type {any} */ a) => a && typeof a.name === "string" && a.name === "SHA256SUMS.txt"
  );

  const wgtAssetUrl =
    wgtAsset && typeof wgtAsset.browser_download_url === "string"
      ? wgtAsset.browser_download_url
      : null;
  const sha256SumsUrl =
    sumsAsset && typeof sumsAsset.browser_download_url === "string"
      ? sumsAsset.browser_download_url
      : null;

  let assetDigest = null;
  if (wgtAsset && typeof wgtAsset.digest === "string") {
    const m = wgtAsset.digest.trim().match(/^sha256:([a-fA-F0-9]{64})$/i);
    if (m) assetDigest = m[1].toLowerCase();
  }

  const currentVersion = options.currentVersion || null;
  const updateAvailable = Boolean(
    wgtAssetUrl && (!currentVersion || compareSemver(latestVersion, currentVersion) > 0)
  );

  return {
    ok: true,
    tagName,
    latestVersion,
    currentVersion,
    updateAvailable,
    releaseUrl: typeof release.html_url === "string" ? release.html_url : null,
    publishedAt: typeof release.published_at === "string" ? release.published_at : null,
    wgtAssetUrl,
    sha256SumsUrl,
    assetDigest,
    verifiable: Boolean(sha256SumsUrl || assetDigest),
  };
}

/**
 * Downloads the latest unsigned `CynthiaTizen.wgt` from GitHub Releases, verifies
 * its SHA-256 checksum against `SHA256SUMS.txt` (or GitHub asset digest) AND validates
 * its PKZIP root layout (`config.xml`, `index.html`, zero path traversal) BEFORE
 * atomically saving into `<cacheDir>/CynthiaTizen.wgt`.
 *
 * @param {{
 *   currentVersion?: string | null,
 *   cacheDir?: string,
 *   releaseApiUrl?: string,
 *   httpsRequest?: typeof https.request,
 *   timeoutMs?: number,
 * }} [options]
 */
export async function applyLatestWgtUpdate(options = {}) {
  const check = await checkLatestWgtRelease(options);
  if (!check.wgtAssetUrl) {
    /** @type {Error & { code?: string }} */
    const err = new Error(
      `Latest GitHub release (${check.tagName || "unknown"}) does not include ${WGT_FILENAME}.`
    );
    err.code = "WGT_ASSET_MISSING";
    throw err;
  }

  /** @type {string | null} */
  let expectedSha256 = check.assetDigest;
  if (check.sha256SumsUrl) {
    const sumsBuf = await fetchTrustedGitHubBuffer(check.sha256SumsUrl, {
      httpsRequest: options.httpsRequest,
      timeoutMs: options.timeoutMs || 10000,
      maxBytes: MAX_JSON_BYTES,
      accept: "text/plain, */*",
    });
    const parsedHash = parseSha256SumsText(sumsBuf.toString("utf8"), WGT_FILENAME);
    if (parsedHash) {
      expectedSha256 = parsedHash;
    }
  }

  if (!expectedSha256) {
    /** @type {Error & { code?: string }} */
    const err = new Error(
      `Refusing unverified download: release ${check.tagName || "latest"} has no SHA256SUMS.txt entry for ${WGT_FILENAME}.`
    );
    err.code = "WGT_CHECKSUM_MISSING";
    throw err;
  }

  const wgtBuffer = await fetchTrustedGitHubBuffer(check.wgtAssetUrl, {
    httpsRequest: options.httpsRequest,
    timeoutMs: options.timeoutMs || 25000,
    maxBytes: MAX_WGT_BYTES,
    accept: "application/octet-stream",
  });

  // 1. Cryptographic SHA-256 verification BEFORE touching disk
  const actualSha256 = crypto.createHash("sha256").update(wgtBuffer).digest("hex");
  if (actualSha256 !== expectedSha256) {
    /** @type {Error & { code?: string }} */
    const err = new Error(
      `SHA-256 verification failed for ${WGT_FILENAME}: expected ${expectedSha256.slice(0, 12)}…, got ${actualSha256.slice(0, 12)}…. Update aborted.`
    );
    err.code = "WGT_SHA256_MISMATCH";
    throw err;
  }

  // 2. PKZIP structure & root config.xml / index.html validation BEFORE touching disk
  let meta;
  try {
    meta = inspectWgtMetadata(wgtBuffer);
  } catch (zipErr) {
    /** @type {Error & { code?: string }} */
    const err = new Error(
      `Downloaded ${WGT_FILENAME} failed archive structure validation: ${
        zipErr instanceof Error ? zipErr.message : String(zipErr)
      }`
    );
    err.code = "WGT_INVALID_ARCHIVE";
    throw err;
  }

  // 3. Atomic write into WGT cache directory
  const cacheDir = resolveWgtCacheDir(options.cacheDir);
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o755 });
  const finalPath = path.join(cacheDir, WGT_FILENAME);
  const tmpPath = path.join(cacheDir, `${WGT_FILENAME}.tmp.${process.pid}.${Date.now()}`);
  try {
    fs.writeFileSync(tmpPath, wgtBuffer);
    fs.renameSync(tmpPath, finalPath);
    fs.writeFileSync(
      path.join(cacheDir, WGT_SHA256_FILENAME),
      `${actualSha256}  ${WGT_FILENAME}\n`,
      "utf8"
    );
  } catch (writeErr) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch (_e) {}
    throw writeErr;
  }

  return {
    ok: true,
    path: finalPath,
    tagName: check.tagName,
    version: meta.version,
    pkgId: meta.pkgId,
    sha256: actualSha256,
    byteLength: wgtBuffer.length,
  };
}
