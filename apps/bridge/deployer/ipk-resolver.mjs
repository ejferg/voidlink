/**
 * Zero-Dependency LG webOS `.ipk` Locator, Metadata Inspector & In-Memory
 * `bootstrap-host.json` Injector for `@voidlink/bridge`.
 *
 * Uses ONLY built-in Node.js modules (`node:crypto`, `node:fs`, `node:os`,
 * `node:path`, `node:zlib`) so standalone Windows `dist/` requires zero `node_modules`.
 *
 * Resolution precedence:
 *  1. Explicit `overridePath` / `VOIDLINK_IPK_PATH` (`source: "override"`)
 *  2. Cached update (`<ipkCacheDir>/VoidLinkWebOS.ipk`, `source: "cached-update"`)
 *  3. Bundled `assets/VoidLinkWebOS.ipk` or `VoidLinkWebOS.ipk` next to the bridge (`source: "bundled"`)
 *  4. Monorepo dev outputs (`apps/webos/release/*.ipk` / `apps/webos/VoidLinkWebOS.ipk`, `source: "workspace"`)
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { compareSemver } from "./wgt-resolver.mjs";

export const IPK_FILENAME = "VoidLinkWebOS.ipk";
export const IPK_SHA256_FILENAME = "VoidLinkWebOS.ipk.sha256";
export const WEBOS_DEFAULT_APP_ID = "com.voidlink.webos";
export const BOOTSTRAP_HOST_FILENAME = "bootstrap-host.json";

const AR_MAGIC = "!<arch>\n";

/**
 * Parses a standard Unix `ar` archive (`!<arch>\n`) into ordered members.
 * @param {Buffer} buffer
 * @returns {Array<{ name: string, content: Buffer }>}
 */
export function parseArArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    throw new Error("Invalid .ipk archive: buffer too small.");
  }
  if (buffer.subarray(0, 8).toString("ascii") !== AR_MAGIC) {
    throw new Error("Invalid .ipk archive: missing Unix ar header (!<arch>).");
  }
  /** @type {Array<{ name: string, content: Buffer }>} */
  const members = [];
  let offset = 8;
  while (offset + 60 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 60);
    if (header[58] !== 0x60 || header[59] !== 0x0a) {
      throw new Error(`Corrupt .ipk ar member header at offset ${offset}.`);
    }
    const rawName = header.subarray(0, 16).toString("ascii").trim().replace(/\/$/, "");
    const size = Number.parseInt(header.subarray(48, 58).toString("ascii").trim(), 10);
    if (!Number.isFinite(size) || size < 0) {
      throw new Error(`Invalid .ipk ar member size for ${rawName}.`);
    }
    offset += 60;
    if (offset + size > buffer.length) {
      throw new Error(`Truncated .ipk ar member "${rawName}".`);
    }
    members.push({
      name: rawName,
      content: Buffer.from(buffer.subarray(offset, offset + size)),
    });
    offset += size + (size % 2);
  }
  return members;
}

/**
 * Serializes members into a standard Unix `ar` archive.
 * @param {Array<{ name: string, content: Buffer, mtime?: number, mode?: number }>} members
 * @returns {Buffer}
 */
export function buildArArchive(members) {
  const chunks = [Buffer.from(AR_MAGIC, "ascii")];
  const defaultMtime = 1700000000;
  for (const member of members) {
    const content = Buffer.from(member.content);
    const nameField = member.name.slice(0, 16).padEnd(16, " ");
    const mtimeField = String(member.mtime ?? defaultMtime).slice(0, 12).padEnd(12, " ");
    const uidField = "0".padEnd(6, " ");
    const gidField = "0".padEnd(6, " ");
    const modeField = (member.mode ?? 0o100644).toString(8).slice(0, 8).padEnd(8, " ");
    const sizeField = String(content.length).slice(0, 10).padEnd(10, " ");
    const headerBuf = Buffer.from(
      nameField + mtimeField + uidField + gidField + modeField + sizeField + "`\n",
      "ascii"
    );
    chunks.push(headerBuf, content);
    if (content.length % 2 === 1) {
      chunks.push(Buffer.from("\n", "ascii"));
    }
  }
  return Buffer.concat(chunks);
}

/** @param {Buffer} buf @param {number} start @param {number} end */
function readNullTerminatedAscii(buf, start, end) {
  let i = start;
  while (i < end && buf[i] !== 0) i += 1;
  return buf.subarray(start, i).toString("utf8");
}

/**
 * Parses a POSIX USTAR tar buffer into entries.
 * @param {Buffer} tarBuf
 * @returns {Array<{ name: string, type: "dir" | "file", content: Buffer, mode: number, mtime: number }>}
 */
export function parseTarArchive(tarBuf) {
  /** @type {Array<{ name: string, type: "dir" | "file", content: Buffer, mode: number, mtime: number }>} */
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readNullTerminatedAscii(header, 0, 100);
    const prefix = readNullTerminatedAscii(header, 345, 500);
    const fullName = prefix ? `${prefix}/${rawName}` : rawName;
    const mode = Number.parseInt(readNullTerminatedAscii(header, 100, 108).trim(), 8) || 0o644;
    const size = Number.parseInt(readNullTerminatedAscii(header, 124, 136).trim(), 8) || 0;
    const mtime = Number.parseInt(readNullTerminatedAscii(header, 136, 148).trim(), 8) || 1700000000;
    const typeFlag = header[156];
    const isDir = typeFlag === 0x35 || fullName.endsWith("/");

    offset += 512;
    const content = isDir ? Buffer.alloc(0) : Buffer.from(tarBuf.subarray(offset, offset + size));
    const padded = Math.ceil(size / 512) * 512;
    offset += padded;

    entries.push({
      name: fullName,
      type: isDir ? "dir" : "file",
      content,
      mode,
      mtime,
    });
  }
  return entries;
}

/** @param {Buffer} buf @param {number} offset @param {number} length @param {number} value */
function writeOctal(buf, offset, length, value) {
  const oct = Math.max(0, Math.floor(value)).toString(8);
  const padded = oct.padStart(length - 1, "0").slice(-(length - 1));
  buf.write(padded, offset, length - 1, "ascii");
  buf[offset + length - 1] = 0;
}

/** @param {string} entryName */
function splitUstarPath(entryName) {
  if (Buffer.byteLength(entryName, "utf8") <= 100) {
    return { name: entryName, prefix: "" };
  }
  const slashIdx = entryName.lastIndexOf("/");
  if (slashIdx > 0) {
    const prefix = entryName.slice(0, slashIdx);
    const name = entryName.slice(slashIdx + 1);
    if (Buffer.byteLength(name, "utf8") <= 100 && Buffer.byteLength(prefix, "utf8") <= 155) {
      return { name, prefix };
    }
  }
  throw new Error(`Tar entry path exceeds USTAR limit: ${entryName}`);
}

/**
 * Builds a POSIX USTAR tar buffer.
 * @param {Array<{ name: string, type?: "dir" | "file", content?: Buffer, mode?: number, mtime?: number }>} entries
 * @returns {Buffer}
 */
export function buildTarArchive(entries) {
  const chunks = [];
  const defaultMtime = 1700000000;
  for (const entry of entries) {
    const isDir = entry.type === "dir";
    const data = isDir ? Buffer.alloc(0) : Buffer.from(entry.content || Buffer.alloc(0));
    const normName = isDir && !entry.name.endsWith("/") ? `${entry.name}/` : entry.name;
    const { name, prefix } = splitUstarPath(normName);

    const header = Buffer.alloc(512, 0);
    header.write(name, 0, Math.min(100, Buffer.byteLength(name, "utf8")), "utf8");
    writeOctal(header, 100, 8, entry.mode ?? (isDir ? 0o755 : 0o644));
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, data.length);
    writeOctal(header, 136, 12, entry.mtime ?? defaultMtime);
    header.fill(0x20, 148, 156);
    header[156] = isDir ? 0x35 : 0x30;
    header.write("ustar", 257, 5, "ascii");
    header[262] = 0;
    header.write("00", 263, 2, "ascii");
    header.write("root", 265, 4, "ascii");
    header.write("root", 297, 4, "ascii");
    writeOctal(header, 329, 8, 0);
    writeOctal(header, 337, 8, 0);
    if (prefix) {
      header.write(prefix, 345, Math.min(155, Buffer.byteLength(prefix, "utf8")), "utf8");
    }

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) checksum += header[i];
    header.write(checksum.toString(8).padStart(6, "0"), 148, 6, "ascii");
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    if (data.length > 0) {
      chunks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

/**
 * Inspects an LG webOS `.ipk` buffer and reads `appinfo.json` metadata.
 * @param {Buffer} ipkBuffer
 * @returns {{ appId: string, version: string, title: string, disableBackHistoryAPI: boolean, appRootPrefix: string, entryNames: string[] }}
 */
export function inspectIpkMetadata(ipkBuffer) {
  const arMembers = parseArArchive(ipkBuffer);
  const dataMember = arMembers.find((m) => m.name === "data.tar.gz");
  if (!dataMember) {
    throw new Error("Invalid .ipk archive: missing data.tar.gz member.");
  }
  const controlMember = arMembers.find((m) => m.name === "control.tar.gz");
  if (!controlMember) {
    throw new Error("Invalid .ipk archive: missing control.tar.gz member.");
  }

  const tarEntries = parseTarArchive(gunzipSync(dataMember.content));
  const entryNames = tarEntries.map((e) => e.name);
  const appInfoEntry = tarEntries.find(
    (e) => e.type === "file" && /(?:^|\/)appinfo\.json$/.test(e.name)
  );
  if (!appInfoEntry) {
    throw new Error("Invalid .ipk archive: missing appinfo.json inside data.tar.gz.");
  }

  const appInfo = JSON.parse(appInfoEntry.content.toString("utf8"));
  const appId = typeof appInfo.id === "string" && appInfo.id.trim() ? appInfo.id.trim() : WEBOS_DEFAULT_APP_ID;
  const version = typeof appInfo.version === "string" && appInfo.version.trim() ? appInfo.version.trim() : "0.0.0";
  const title = typeof appInfo.title === "string" && appInfo.title.trim() ? appInfo.title.trim() : "VoidLink";
  const appRootPrefix = appInfoEntry.name.replace(/\/appinfo\.json$/, "");

  const hasIndex = tarEntries.some(
    (e) => e.type === "file" && e.name === `${appRootPrefix}/index.html`
  );
  if (!hasIndex) {
    throw new Error(`Invalid .ipk archive: missing ${appRootPrefix}/index.html.`);
  }

  return {
    appId,
    version,
    title,
    disableBackHistoryAPI: appInfo.disableBackHistoryAPI === true,
    appRootPrefix,
    entryNames,
  };
}

/**
 * Non-destructively injects `bootstrap-host.json` into an LG webOS `.ipk` buffer
 * purely in memory (updates `data.tar.gz` and `control.tar.gz` Installed-Size).
 * Never logs `apiToken`.
 *
 * @param {Buffer} ipkBuffer
 * @param {import("@voidlink/core").BootstrapHostPayload | null | undefined} bootstrapHost
 * @returns {{ ipkBuffer: Buffer, appId: string, injectedBootstrap: boolean }}
 */
export function injectBootstrapHostIntoIpk(ipkBuffer, bootstrapHost) {
  const meta = inspectIpkMetadata(ipkBuffer);
  if (!bootstrapHost) {
    return { ipkBuffer, appId: meta.appId, injectedBootstrap: false };
  }

  const arMembers = parseArArchive(ipkBuffer);
  const dataMember = arMembers.find((m) => m.name === "data.tar.gz");
  const controlMember = arMembers.find((m) => m.name === "control.tar.gz");
  if (!dataMember || !controlMember) {
    throw new Error("Invalid .ipk archive: missing control.tar.gz or data.tar.gz.");
  }

  const dataEntries = parseTarArchive(gunzipSync(dataMember.content));
  const bootstrapEntryPath = `${meta.appRootPrefix}/${BOOTSTRAP_HOST_FILENAME}`;
  const bootstrapJsonBuf = Buffer.from(JSON.stringify(bootstrapHost, null, 2) + "\n", "utf8");

  const filteredData = dataEntries.filter((e) => e.name !== bootstrapEntryPath);
  filteredData.push({
    name: bootstrapEntryPath,
    type: "file",
    content: bootstrapJsonBuf,
    mode: 0o644,
    mtime: 1700000000,
  });

  let installedSize = 0;
  for (const e of filteredData) {
    if (e.type === "file") installedSize += e.content.length;
  }

  const controlEntries = parseTarArchive(gunzipSync(controlMember.content)).map((entry) => {
    if (entry.type === "file" && /(?:^|\/)control$/.test(entry.name)) {
      const text = entry.content.toString("utf8");
      const updated = /^Installed-Size:\s*\d+/m.test(text)
        ? text.replace(/^Installed-Size:\s*\d+/m, `Installed-Size: ${installedSize}`)
        : `${text.trimEnd()}\nInstalled-Size: ${installedSize}\n`;
      return { ...entry, content: Buffer.from(updated, "utf8") };
    }
    return entry;
  });

  const nextMembers = arMembers.map((m) => {
    if (m.name === "control.tar.gz") {
      return { name: m.name, content: gzipSync(buildTarArchive(controlEntries)) };
    }
    if (m.name === "data.tar.gz") {
      return { name: m.name, content: gzipSync(buildTarArchive(filteredData)) };
    }
    return m;
  });

  return {
    ipkBuffer: buildArArchive(nextMembers),
    appId: meta.appId,
    injectedBootstrap: true,
  };
}

/** @param {string} [overrideDir] */
export function resolveIpkCacheDir(overrideDir) {
  const explicit =
    (typeof overrideDir === "string" && overrideDir.trim()) ||
    (typeof process.env.VOIDLINK_IPK_CACHE_DIR === "string" &&
      process.env.VOIDLINK_IPK_CACHE_DIR.trim()) ||
    "";
  if (explicit) return path.resolve(explicit);

  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "VoidLinkBridge", "ipk");
  }
  return path.join(os.homedir(), ".voidlink-bridge", "ipk");
}

/**
 * @param {string} filePath
 * @param {"override" | "cached-update" | "bundled" | "workspace"} source
 */
function inspectIpkCandidateFile(filePath, source) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 68) return null;
    const buf = fs.readFileSync(filePath);
    const meta = inspectIpkMetadata(buf);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    return {
      path: filePath,
      version: meta.version,
      appId: meta.appId,
      title: meta.title,
      byteLength: stat.size,
      sha256,
      source,
    };
  } catch (_err) {
    return null;
  }
}

/**
 * Locates the active `VoidLinkWebOS.ipk` payload and reads its non-secret metadata.
 *
 * @param {{ runtimeDir: string, overridePath?: string, cacheDir?: string }} options
 */
export function resolveIpkInfo(options) {
  const runtimeDir = options.runtimeDir || process.cwd();
  const explicit =
    (typeof options.overridePath === "string" && options.overridePath.trim()) ||
    (typeof process.env.VOIDLINK_IPK_PATH === "string" && process.env.VOIDLINK_IPK_PATH.trim()) ||
    "";
  const cacheDir = resolveIpkCacheDir(options.cacheDir);
  const cachedPath = path.join(cacheDir, IPK_FILENAME);

  /** @type {string[]} */
  const searchedPaths = [];

  if (explicit) {
    const resolvedExplicit = path.resolve(explicit);
    searchedPaths.push(resolvedExplicit);
    const found = inspectIpkCandidateFile(resolvedExplicit, "override");
    if (found) {
      return { available: true, ...found, searchedPaths };
    }
  }

  searchedPaths.push(cachedPath);
  const cachedCandidate = inspectIpkCandidateFile(cachedPath, "cached-update");

  const bundledPaths = [
    path.join(runtimeDir, "assets", IPK_FILENAME),
    path.join(runtimeDir, IPK_FILENAME),
  ];
  let bundledCandidate = null;
  for (const bp of bundledPaths) {
    searchedPaths.push(bp);
    if (!bundledCandidate) {
      bundledCandidate = inspectIpkCandidateFile(bp, "bundled");
    }
  }

  if (cachedCandidate && bundledCandidate) {
    const winner =
      compareSemver(cachedCandidate.version, bundledCandidate.version) >= 0
        ? cachedCandidate
        : bundledCandidate;
    return { available: true, ...winner, searchedPaths };
  }
  if (cachedCandidate) return { available: true, ...cachedCandidate, searchedPaths };
  if (bundledCandidate) return { available: true, ...bundledCandidate, searchedPaths };

  // Monorepo dev outputs (`apps/webos/release/*.ipk` or `apps/webos/VoidLinkWebOS.ipk`)
  const workspaceReleaseDir = path.resolve(runtimeDir, "..", "webos", "release");
  /** @type {string[]} */
  const workspacePaths = [];
  if (fs.existsSync(workspaceReleaseDir)) {
    try {
      const ipkFiles = fs
        .readdirSync(workspaceReleaseDir)
        .filter((f) => f.endsWith(".ipk"))
        .sort()
        .reverse();
      for (const f of ipkFiles) {
        workspacePaths.push(path.join(workspaceReleaseDir, f));
      }
    } catch (_err) {}
  }
  workspacePaths.push(path.resolve(runtimeDir, "..", "webos", IPK_FILENAME));

  for (const wp of workspacePaths) {
    searchedPaths.push(wp);
    const found = inspectIpkCandidateFile(wp, "workspace");
    if (found) {
      return { available: true, ...found, searchedPaths };
    }
  }

  return {
    available: false,
    path: null,
    version: null,
    appId: WEBOS_DEFAULT_APP_ID,
    title: "VoidLink",
    byteLength: 0,
    sha256: null,
    source: null,
    searchedPaths,
    reason:
      "VoidLinkWebOS.ipk not found. Run `pnpm build:ipk` to package @voidlink/webos.",
  };
}
