#!/usr/bin/env node
/**
 * Cross-platform Unsigned Public `.wgt` Packager for Samsung Tizen 6.5–10 TVs.
 *
 * Requires ZERO Tizen Studio SDK or external `zip` binary:
 *  1. Runs the strict chrome80 Vite production build (`apps/tizen/dist`).
 *  2. Stages a clean copy, sanitizing `config.xml`'s `version` strictly to `X.Y.Z`
 *     from `RELEASE_VERSION` (e.g. `v1.2.0-rc.1` -> `1.2.0`) or `package.json`.
 *  3. Audits `config.xml` against Samsung Public-level privileges (rejecting any
 *     Partner/Platform-only privileges that break consumer certs in Apps2Samsung / TizenBrew).
 *  4. Verifies `$WEBAPIS/webapis/webapis.js` and absence of `type="module"` in `index.html`.
 *  5. Strips any `author-signature.xml`, `signature*.xml`, `.DS_Store`, or `__MACOSX` files.
 *  6. Writes a flat root-level PKZIP `.wgt` archive (`apps/tizen/release/CynthiaTizen.wgt`).
 */

import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const APP_DIR = resolve(__dirname, "..");
const DEFAULT_DIST_DIR = resolve(APP_DIR, "dist");
const DEFAULT_STAGE_DIR = resolve(APP_DIR, "build/wgt-unsigned-stage");
const DEFAULT_OUT_WGT = resolve(APP_DIR, "release/CynthiaTizen.wgt");

export const STRICT_TIZEN_VERSION_RE = /^\d+\.\d+\.\d+$/;
export const FORBIDDEN_ARCHIVE_ENTRY_RE =
  /(?:^|\/)(?:author-signature\.xml|signature\d*\.xml|\.DS_Store|Thumbs\.db)(?:$)|(?:^|\/)__MACOSX(?:\/|$)/i;

/**
 * Samsung Tizen TV Public-level privileges safe for consumer developer certificates
 * (Apps2Samsung, TizenBrew, and Tizen Studio Public profiles).
 * Partner/Platform privileges (e.g. systemmanager, productinfo, *.partner) MUST NEVER appear here.
 */
export const PUBLIC_TIZEN_PRIVILEGES = new Set([
  "http://tizen.org/privilege/internet",
  "http://tizen.org/privilege/tv.inputdevice",
  "http://developer.samsung.com/privilege/network.public",
  "http://tizen.org/privilege/system",
  "http://tizen.org/privilege/tv.display",
  "http://tizen.org/privilege/filesystem.read",
  "http://tizen.org/privilege/filesystem.write",
  "http://tizen.org/privilege/application.info",
  "http://tizen.org/privilege/application.launch",
  "http://tizen.org/privilege/network.get",
]);

/**
 * Sanitizes a raw release tag or package version into Samsung Tizen's strict `X.Y.Z` format.
 * Examples:
 *  - `"v1.2.3"` -> `"1.2.3"`
 *  - `"v0.2.0-rc.1"` -> `"0.2.0"`
 *  - `"1.4.0-beta.2+sha.abc"` -> `"1.4.0"`
 * Throws loudly if the sanitized result does not strictly match `/^\d+\.\d+\.\d+$/`.
 *
 * @param {string} rawVersion
 * @returns {string}
 */
export function sanitizeTizenVersion(rawVersion) {
  if (typeof rawVersion !== "string") {
    throw new Error(`Invalid Tizen widget version: expected string, got ${typeof rawVersion}`);
  }
  const trimmed = rawVersion.trim();
  if (!trimmed) {
    throw new Error("Invalid Tizen widget version: version string is empty");
  }
  const withoutLeadingV = trimmed.replace(/^[vV]/, "");
  const coreVersion = withoutLeadingV.split(/[-+]/)[0];

  if (!STRICT_TIZEN_VERSION_RE.test(coreVersion)) {
    throw new Error(
      `Invalid Tizen widget version "${rawVersion}" (sanitized: "${coreVersion}"). ` +
        `Samsung Tizen config.xml strictly requires X.Y.Z matching ${STRICT_TIZEN_VERSION_RE}.`
    );
  }
  return coreVersion;
}

/**
 * Updates the `<widget ... version="...">` attribute in `config.xml` to a verified `X.Y.Z` value.
 * Leaves `required_version` and other attributes completely untouched.
 *
 * @param {string} xmlContent
 * @param {string} version
 * @returns {string}
 */
export function applyVersionToConfigXml(xmlContent, version) {
  const sanitized = sanitizeTizenVersion(version);
  const widgetTagRe = /(<widget\b[^>]*?\bversion=")([^"]*)("[^>]*>)/;
  if (!widgetTagRe.test(xmlContent)) {
    throw new Error('Could not locate <widget ... version="..."> attribute in config.xml');
  }
  return xmlContent.replace(widgetTagRe, `$1${sanitized}$3`);
}

/**
 * Audits a Tizen `config.xml` for public unsigned distribution:
 *  - Strict `version="X.Y.Z"` attribute on `<widget>`
 *  - `<access origin="*" subdomains="true"/>`
 *  - `http://developer.samsung.com/privilege/network.public`
 *  - Zero Partner/Platform or non-public privileges
 *
 * @param {string} xmlContent
 * @returns {{ version: string, privileges: string[] }}
 */
export function auditPublicTizenConfigXml(xmlContent) {
  const versionMatch = xmlContent.match(/<widget\b[^>]*?\bversion="([^"]*)"/);
  if (!versionMatch) {
    throw new Error('config.xml is missing <widget ... version="..."> attribute');
  }
  const version = versionMatch[1];
  if (!STRICT_TIZEN_PRIVILEGES_CHECK_VERSION(version)) {
    throw new Error(
      `config.xml widget version "${version}" does not strictly match X.Y.Z (${STRICT_TIZEN_VERSION_RE})`
    );
  }

  if (!xmlContent.includes('<access origin="*" subdomains="true"/>')) {
    throw new Error('config.xml is missing <access origin="*" subdomains="true"/>');
  }

  const privileges = [];
  const privRe = /<tizen:privilege\s+name="([^"]+)"\s*\/>/g;
  let match;
  while ((match = privRe.exec(xmlContent)) !== null) {
    privileges.push(match[1]);
  }

  if (!privileges.includes("http://developer.samsung.com/privilege/network.public")) {
    throw new Error(
      "config.xml is missing required Samsung Product API privilege http://developer.samsung.com/privilege/network.public"
    );
  }

  const nonPublic = privileges.filter((priv) => !PUBLIC_TIZEN_PRIVILEGES.has(priv));
  if (nonPublic.length > 0) {
    throw new Error(
      `config.xml contains non-public or unapproved privileges that may fail consumer Samsung certs: ${nonPublic.join(", ")}`
    );
  }

  return { version, privileges };
}

/** @param {string} version */
function STRICT_TIZEN_PRIVILEGES_CHECK_VERSION(version) {
  return STRICT_TIZEN_VERSION_RE.test(version);
}

// --- Pure Node.js deterministic PKZIP writer (zero external deps, cross-platform) ---

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/** @param {Buffer} buf */
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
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
 * Creates a standard PKZIP 2.0 archive Buffer from `{ name, data, mtime? }` entries.
 * All entry names MUST be normalized POSIX relative paths (e.g. `config.xml`, `assets/app.js`).
 *
 * @param {Array<{ name: string, data: Buffer, mtime?: Date }>} entries
 * @returns {Buffer}
 */
export function createZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const normalizedName = entry.name.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalizedName || normalizedName.startsWith("../") || normalizedName.includes("/../")) {
      throw new Error(`Unsafe ZIP entry path: "${entry.name}"`);
    }

    const nameBuf = Buffer.from(normalizedName, "utf8");
    const rawData = entry.data;
    const deflated = deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const compressedData = useDeflate ? deflated : rawData;
    const compressionMethod = useDeflate ? 8 : 0;
    const checksum = crc32(rawData);
    const { dosTime, dosDate } = toDosDateTime(entry.mtime || new Date("2026-01-01T00:00:00Z"));
    // General purpose bit 11 (0x0800): UTF-8 filename encoding
    const gpFlags = 0x0800;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    localHeader.writeUInt16LE(gpFlags, 6);
    localHeader.writeUInt16LE(compressionMethod, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // Extra field length

    localParts.push(localHeader, nameBuf, compressedData);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory file header signature
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // Version made by: Unix (3) + 2.0
    centralHeader.writeUInt16LE(20, 6); // Version needed to extract
    centralHeader.writeUInt16LE(gpFlags, 8);
    centralHeader.writeUInt16LE(compressionMethod, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // Extra field length
    centralHeader.writeUInt16LE(0, 32); // File comment length
    centralHeader.writeUInt16LE(0, 34); // Disk number start
    centralHeader.writeUInt16LE(0, 36); // Internal file attributes
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // External file attributes (-rw-r--r--)
    centralHeader.writeUInt32LE(offset, 42); // Relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // End of central directory signature
  eocd.writeUInt16LE(0, 4); // Disk number
  eocd.writeUInt16LE(0, 6); // Central directory start disk
  eocd.writeUInt16LE(entries.length, 8); // Entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // Total entries
  eocd.writeUInt32LE(centralDirectory.length, 12); // Central directory size
  eocd.writeUInt32LE(offset, 16); // Central directory offset
  eocd.writeUInt16LE(0, 20); // Comment length

  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

/**
 * Strips any signing XMLs or OS junk recursively inside `rootDir`.
 * @param {string} rootDir
 * @returns {string[]} removed relative paths
 */
export function stripForbiddenStageFiles(rootDir) {
  const removed = [];

  /** @param {string} currentDir */
  function walk(currentDir) {
    for (const dirent of readdirSync(currentDir, { withFileTypes: true })) {
      const fullPath = resolve(currentDir, dirent.name);
      const relPosix = relative(rootDir, fullPath).split("\\").join("/");
      if (FORBIDDEN_ARCHIVE_ENTRY_RE.test(relPosix)) {
        rmSync(fullPath, { recursive: true, force: true });
        removed.push(relPosix);
        continue;
      }
      if (dirent.isDirectory()) {
        walk(fullPath);
      }
    }
  }

  walk(rootDir);
  return removed;
}

/**
 * Collects all files under `rootDir` sorted lexicographically with POSIX paths.
 * @param {string} rootDir
 * @returns {Array<{ name: string, data: Buffer, mtime: Date }>}
 */
function collectStageEntries(rootDir) {
  /** @type {Array<{ name: string, data: Buffer, mtime: Date }>} */
  const entries = [];

  /** @param {string} currentDir */
  function walk(currentDir) {
    const dirents = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    for (const dirent of dirents) {
      const fullPath = resolve(currentDir, dirent.name);
      const relPosix = relative(rootDir, fullPath)
        .split("\\")
        .join("/")
        .replace(/^\/+/, "");
      if (FORBIDDEN_ARCHIVE_ENTRY_RE.test(relPosix)) {
        continue;
      }
      if (dirent.isDirectory()) {
        walk(fullPath);
      } else if (dirent.isFile()) {
        const stats = statSync(fullPath);
        entries.push({
          name: posix.normalize(relPosix),
          data: readFileSync(fullPath),
          mtime: stats.mtime,
        });
      }
    }
  }

  walk(rootDir);
  return entries;
}

/**
 * Resolves the sanitized `X.Y.Z` widget version from `releaseVersion` (if provided) or `package.json`.
 *
 * @param {{ releaseVersion?: string, appDir?: string }} [options]
 * @returns {string}
 */
export function resolveTargetTizenVersion(options = {}) {
  const appDir = options.appDir || APP_DIR;
  const rawRelease = typeof options.releaseVersion === "string" ? options.releaseVersion.trim() : "";
  if (rawRelease) {
    return sanitizeTizenVersion(rawRelease);
  }
  const pkgJsonPath = resolve(appDir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
  return sanitizeTizenVersion(pkg.version);
}

/**
 * Builds and packages an unsigned public `CynthiaTizen.wgt` archive.
 *
 * @param {{
 *   appDir?: string,
 *   distDir?: string,
 *   stageDir?: string,
 *   outWgt?: string,
 *   releaseVersion?: string,
 *   skipBuild?: boolean,
 * }} [options]
 */
export function packageUnsignedWgt(options = {}) {
  const appDir = options.appDir || APP_DIR;
  const distDir = options.distDir || resolve(appDir, "dist");
  const stageDir = options.stageDir || resolve(appDir, "build/wgt-unsigned-stage");
  const outWgt = options.outWgt || resolve(appDir, "release/CynthiaTizen.wgt");
  const releaseVersion =
    options.releaseVersion !== undefined
      ? options.releaseVersion
      : process.env.RELEASE_VERSION || "";

  const widgetVersion = resolveTargetTizenVersion({ releaseVersion, appDir });

  if (!options.skipBuild) {
    console.log("==> [1/5] Building @cynthia/tizen Vite production bundle (chrome80)...");
    const viteBin = resolve(appDir, "node_modules/vite/bin/vite.js");
    if (existsSync(viteBin)) {
      execFileSync(process.execPath, [viteBin, "build"], {
        cwd: appDir,
        stdio: "inherit",
      });
    } else {
      execFileSync("pnpm", ["run", "build"], {
        cwd: appDir,
        stdio: "inherit",
        shell: process.platform === "win32",
      });
    }
  }

  console.log("==> [2/5] Preparing clean unsigned staging directory...");
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  cpSync(distDir, stageDir, { recursive: true });

  // Ensure config.xml, icon.png, and splash-1920x1080.png are copied from apps/tizen/tizen/ if absent
  for (const requiredAsset of ["config.xml", "icon.png", "splash-1920x1080.png"]) {
    const stagedPath = resolve(stageDir, requiredAsset);
    if (!existsSync(stagedPath)) {
      const fallbackSrc = resolve(appDir, "tizen", requiredAsset);
      if (existsSync(fallbackSrc)) {
        cpSync(fallbackSrc, stagedPath);
      }
    }
  }

  for (const requiredRoot of ["index.html", "config.xml", "icon.png"]) {
    if (!existsSync(resolve(stageDir, requiredRoot))) {
      throw new Error(`Missing required widget root file in staged build: ${requiredRoot}`);
    }
  }

  console.log(`==> [3/5] Syncing config.xml version -> ${widgetVersion} & auditing public privileges...`);
  const stagedConfigPath = resolve(stageDir, "config.xml");
  const rawConfig = readFileSync(stagedConfigPath, "utf8");
  const updatedConfig = applyVersionToConfigXml(rawConfig, widgetVersion);
  const audit = auditPublicTizenConfigXml(updatedConfig);
  writeFileSync(stagedConfigPath, updatedConfig, "utf8");

  const stagedIndexHtml = readFileSync(resolve(stageDir, "index.html"), "utf8");
  if (!stagedIndexHtml.includes('src="$WEBAPIS/webapis/webapis.js"')) {
    throw new Error('Staged index.html is missing literal src="$WEBAPIS/webapis/webapis.js"');
  }
  if (stagedIndexHtml.includes('type="module"')) {
    throw new Error('Staged index.html contains type="module" (unsafe for Tizen file:// origins)');
  }

  console.log("==> [4/5] Stripping any signature XMLs and OS junk...");
  const removedForbidden = stripForbiddenStageFiles(stageDir);
  if (removedForbidden.length > 0) {
    console.log(`    Removed forbidden files from stage: ${removedForbidden.join(", ")}`);
  }

  console.log(`==> [5/5] Writing flat unsigned .wgt archive -> ${outWgt}...`);
  const entries = collectStageEntries(stageDir);
  const entryNames = entries.map((e) => e.name);
  if (!entryNames.includes("config.xml") || !entryNames.includes("index.html")) {
    throw new Error("Archive root must contain config.xml and index.html directly");
  }
  for (const name of entryNames) {
    if (FORBIDDEN_ARCHIVE_ENTRY_RE.test(name)) {
      throw new Error(`Forbidden entry leaked into archive list: ${name}`);
    }
  }

  mkdirSync(dirname(outWgt), { recursive: true });
  const zipBuf = createZipBuffer(entries);
  writeFileSync(outWgt, zipBuf);
  rmSync(stageDir, { recursive: true, force: true });

  const sizeKb = (zipBuf.length / 1024).toFixed(1);
  console.log("");
  console.log(`SUCCESS: Packaged unsigned ${outWgt}`);
  console.log(`  Widget Version: ${audit.version}`);
  console.log(`  Privileges: ${audit.privileges.length} (all Samsung Public-level verified)`);
  console.log(`  Entries: ${entries.length}`);
  console.log(`  Size: ${sizeKb} KB`);

  return {
    outWgt,
    version: audit.version,
    privileges: audit.privileges,
    entryNames,
    byteLength: zipBuf.length,
  };
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  return resolve(process.argv[1]) === __filename;
}

if (isDirectExecution()) {
  const args = process.argv.slice(2);
  const skipBuild = args.includes("--skip-build");
  const outIndex = args.indexOf("--out");
  const outWgt =
    outIndex >= 0 && args[outIndex + 1]
      ? resolve(process.cwd(), args[outIndex + 1])
      : process.env.WGT_OUT_PATH
        ? resolve(process.cwd(), process.env.WGT_OUT_PATH)
        : DEFAULT_OUT_WGT;

  packageUnsignedWgt({
    appDir: APP_DIR,
    distDir: DEFAULT_DIST_DIR,
    stageDir: DEFAULT_STAGE_DIR,
    outWgt,
    skipBuild,
  });
}
