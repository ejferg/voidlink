#!/usr/bin/env node
/**
 * Cross-platform `.ipk` Packager for LG webOS 6–26 Smart TVs & Smart Monitors.
 *
 * Requires ZERO LG webOS SDK / `ares-package` installation and works identically
 * on macOS, Linux, and Windows CI:
 *  1. Runs the strict `chrome79` Vite production build (`apps/webos/dist`).
 *  2. Stages a clean copy, sanitizing `appinfo.json`'s `version` to strict `X.Y.Z`
 *     from `RELEASE_VERSION` or `package.json`.
 *  3. Audits `appinfo.json` (`disableBackHistoryAPI: true`, lowercase reverse-DNS `id`,
 *     required icon assets) and verifies `index.html` has zero `type="module"` scripts.
 *  4. Strips macOS/Windows OS junk (`.DS_Store`, `Thumbs.db`, `__MACOSX`).
 *  5. Emits a spec-compliant opkg/webOS Unix `ar` `.ipk` archive containing:
 *       - `debian-binary` (`2.0\n`)
 *       - `control.tar.gz` (`./control` with `webOS-Package-Format-Version: 2`)
 *       - `data.tar.gz` (`./usr/palm/applications/<appId>/...`)
 */

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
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
import { gzipSync } from "node:zlib";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const APP_DIR = resolve(__dirname, "..");
const DEFAULT_DIST_DIR = resolve(APP_DIR, "dist");
const DEFAULT_STAGE_DIR = resolve(APP_DIR, "build/ipk-stage");
const DEFAULT_RELEASE_DIR = resolve(APP_DIR, "release");
const DEFAULT_ALIAS_IPK = resolve(APP_DIR, "CynthiaWebOS.ipk");

export const STRICT_WEBOS_VERSION_RE = /^\d+\.\d+\.\d+$/;
export const WEBOS_APP_ID_RE = /^[a-z0-9][a-z0-9.-]*\.[a-z0-9-]+$/;
export const FORBIDDEN_IPK_ENTRY_RE =
  /(?:^|\/)(?:\.DS_Store|Thumbs\.db)(?:$)|(?:^|\/)__MACOSX(?:\/|$)/i;

/**
 * Sanitizes a release tag or semver string strictly into `X.Y.Z`.
 * Examples: `"v1.2.3"` -> `"1.2.3"`, `"1.0.0-rc.1"` -> `"1.0.0"`.
 */
export function sanitizeWebOsVersion(rawVersion) {
  if (typeof rawVersion !== "string") {
    throw new Error(`Invalid webOS app version: expected string, got ${typeof rawVersion}`);
  }
  const trimmed = rawVersion.trim();
  if (!trimmed) {
    throw new Error("Invalid webOS app version: version string is empty");
  }
  const withoutLeadingV = trimmed.replace(/^[vV]/, "");
  const coreVersion = withoutLeadingV.split(/[-+]/)[0];
  if (!STRICT_WEBOS_VERSION_RE.test(coreVersion)) {
    throw new Error(
      `Invalid webOS app version "${rawVersion}" (sanitized: "${coreVersion}"). ` +
        `LG webOS appinfo.json strictly requires X.Y.Z matching ${STRICT_WEBOS_VERSION_RE}.`
    );
  }
  return coreVersion;
}

/**
 * Audits an LG webOS `appinfo.json` object for required Smart TV invariants.
 */
export function auditWebOsAppInfo(appInfo) {
  if (!appInfo || typeof appInfo !== "object") {
    throw new Error("Invalid appinfo.json: expected JSON object");
  }
  const id = typeof appInfo.id === "string" ? appInfo.id.trim() : "";
  if (!WEBOS_APP_ID_RE.test(id)) {
    throw new Error(
      `Invalid appinfo.json id "${id}": must be lowercase reverse-DNS (e.g. io.github.cynthiaplay.cynthia)`
    );
  }
  const version = typeof appInfo.version === "string" ? appInfo.version.trim() : "";
  if (!STRICT_WEBOS_VERSION_RE.test(version)) {
    throw new Error(
      `Invalid appinfo.json version "${version}": does not strictly match X.Y.Z`
    );
  }
  if (appInfo.type !== "web") {
    throw new Error(`Invalid appinfo.json type "${appInfo.type}": expected "web"`);
  }
  if (appInfo.main !== "index.html") {
    throw new Error(`Invalid appinfo.json main "${appInfo.main}": expected "index.html"`);
  }
  if (appInfo.disableBackHistoryAPI !== true) {
    throw new Error(
      "appinfo.json MUST set disableBackHistoryAPI: true so LG webOS hardware Back (keyCode 461) reaches the app"
    );
  }
  if (typeof appInfo.icon !== "string" || !appInfo.icon.trim()) {
    throw new Error("appinfo.json is missing required icon filename");
  }
  if (typeof appInfo.largeIcon !== "string" || !appInfo.largeIcon.trim()) {
    throw new Error("appinfo.json is missing required largeIcon filename");
  }
  return {
    id,
    version,
    title: typeof appInfo.title === "string" && appInfo.title.trim() ? appInfo.title.trim() : "Cynthia",
    vendor: typeof appInfo.vendor === "string" && appInfo.vendor.trim() ? appInfo.vendor.trim() : "Cynthia Play",
    icon: appInfo.icon.trim(),
    largeIcon: appInfo.largeIcon.trim(),
  };
}

export function applyVersionToAppInfo(appInfoRaw, version) {
  const sanitized = sanitizeWebOsVersion(version);
  const parsed = typeof appInfoRaw === "string" ? JSON.parse(appInfoRaw) : Object.assign({}, appInfoRaw);
  parsed.version = sanitized;
  return JSON.stringify(parsed, null, 2) + "\n";
}

function writeOctal(buf, offset, length, value) {
  const oct = Math.max(0, Math.floor(value)).toString(8);
  const padded = oct.padStart(length - 1, "0").slice(-(length - 1));
  buf.write(padded, offset, length - 1, "ascii");
  buf[offset + length - 1] = 0;
}

function splitUstarPath(entryName) {
  const nameBytes = Buffer.byteLength(entryName, "utf8");
  if (nameBytes <= 100) {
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
  throw new Error(`Tar entry path exceeds POSIX USTAR 255-byte limit: ${entryName}`);
}

/**
 * Builds a POSIX USTAR tar buffer (512-byte header blocks + 1024-byte EOF marker).
 * Each entry: `{ name: string, type?: "file" | "dir", content?: Buffer, mode?: number, mtime?: number }`.
 */
export function buildTarBuffer(entries) {
  const chunks = [];
  const defaultMtime = 1700000000;

  for (const entry of entries) {
    const isDir = entry.type === "dir";
    const data = isDir ? Buffer.alloc(0) : Buffer.from(entry.content || Buffer.alloc(0));
    const normalizedName = isDir && !entry.name.endsWith("/") ? entry.name + "/" : entry.name;
    const { name, prefix } = splitUstarPath(normalizedName);

    const header = Buffer.alloc(512, 0);
    header.write(name, 0, Math.min(100, Buffer.byteLength(name, "utf8")), "utf8");
    writeOctal(header, 100, 8, entry.mode ?? (isDir ? 0o755 : 0o644));
    writeOctal(header, 108, 8, 0); // uid
    writeOctal(header, 116, 8, 0); // gid
    writeOctal(header, 124, 12, data.length);
    writeOctal(header, 136, 12, entry.mtime ?? defaultMtime);
    // Checksum placeholder: 8 ASCII spaces
    header.fill(0x20, 148, 156);
    header[156] = isDir ? 0x35 : 0x30; // '5' directory, '0' regular file
    header.write("ustar", 257, 5, "ascii");
    header[262] = 0;
    header.write("00", 263, 2, "ascii");
    header.write("root", 265, 4, "ascii");
    header.write("root", 297, 4, "ascii");
    writeOctal(header, 329, 8, 0); // devmajor
    writeOctal(header, 337, 8, 0); // devminor
    if (prefix) {
      header.write(prefix, 345, Math.min(155, Buffer.byteLength(prefix, "utf8")), "utf8");
    }

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) {
      checksum += header[i];
    }
    const chkStr = checksum.toString(8).padStart(6, "0");
    header.write(chkStr, 148, 6, "ascii");
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    if (data.length > 0) {
      chunks.push(data);
      const rem = data.length % 512;
      if (rem !== 0) {
        chunks.push(Buffer.alloc(512 - rem, 0));
      }
    }
  }

  // Two 512-byte zero blocks terminate a POSIX tar archive
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

/**
 * Builds a standard Unix `ar` archive (`!<arch>\n` + 60-byte member headers).
 * Each member: `{ name: string, content: Buffer, mtime?: number, mode?: number }`.
 */
export function buildArBuffer(members) {
  const chunks = [Buffer.from("!<arch>\n", "ascii")];
  const defaultMtime = 1700000000;

  for (const member of members) {
    const content = Buffer.from(member.content);
    const nameField = member.name.slice(0, 16).padEnd(16, " ");
    const mtimeField = String(member.mtime ?? defaultMtime).slice(0, 12).padEnd(12, " ");
    const uidField = "0".padEnd(6, " ");
    const gidField = "0".padEnd(6, " ");
    const modeField = (member.mode ?? 0o100644).toString(8).slice(0, 8).padEnd(8, " ");
    const sizeField = String(content.length).slice(0, 10).padEnd(10, " ");
    const headerStr = nameField + mtimeField + uidField + gidField + modeField + sizeField + "`\n";
    const headerBuf = Buffer.from(headerStr, "ascii");
    if (headerBuf.length !== 60) {
      throw new Error(`Invalid ar header size for ${member.name}: ${headerBuf.length}`);
    }
    chunks.push(headerBuf, content);
    if (content.length % 2 === 1) {
      chunks.push(Buffer.from("\n", "ascii"));
    }
  }

  return Buffer.concat(chunks);
}

function walkStagedFiles(rootDir, currentDir = rootDir, acc = { dirs: [], files: [] }) {
  const items = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const item of items) {
    const fullPath = resolve(currentDir, item.name);
    const relPosix = relative(rootDir, fullPath).split("\\").join("/");
    if (FORBIDDEN_IPK_ENTRY_RE.test(relPosix)) {
      rmSync(fullPath, { recursive: true, force: true });
      continue;
    }
    if (item.isDirectory()) {
      acc.dirs.push(relPosix);
      walkStagedFiles(rootDir, fullPath, acc);
    } else if (item.isFile()) {
      acc.files.push({ relPath: relPosix, fullPath });
    }
  }
  return acc;
}

export function buildWebOsControlText(meta, installedSizeBytes) {
  return [
    `Package: ${meta.id}`,
    `Version: ${meta.version}`,
    "Section: misc",
    "Priority: optional",
    "Architecture: all",
    `Installed-Size: ${installedSizeBytes}`,
    `Maintainer: ${meta.vendor} <cynthia-play@users.noreply.github.com>`,
    `Description: ${meta.title} low-latency WebRTC game streaming client for LG webOS`,
    "webOS-Package-Format-Version: 2",
    "webOS-Packager-Version: 1.0.0",
    "",
  ].join("\n");
}

/**
 * Builds and packages an LG webOS `.ipk` archive.
 */
export function packageWebOsIpk(options = {}) {
  const appDir = options.appDir ? resolve(options.appDir) : APP_DIR;
  const distDir = options.distDir ? resolve(options.distDir) : DEFAULT_DIST_DIR;
  const stageDir = options.stageDir ? resolve(options.stageDir) : DEFAULT_STAGE_DIR;
  const skipBuild = Boolean(options.skipBuild);

  const pkgJsonPath = resolve(appDir, "package.json");
  const pkgJson = existsSync(pkgJsonPath)
    ? JSON.parse(readFileSync(pkgJsonPath, "utf8"))
    : { version: "1.0.0" };
  const rawVersion =
    options.releaseVersion || process.env.RELEASE_VERSION || pkgJson.version || "1.0.0";
  const version = sanitizeWebOsVersion(rawVersion);

  if (!skipBuild) {
    console.log("==> [1/5] Building @cynthia/webos Vite production bundle (chrome79)...");
    execFileSync("pnpm", ["run", "build"], { cwd: appDir, stdio: "inherit" });
  }

  if (!existsSync(distDir)) {
    throw new Error(`Missing built dist directory: ${distDir}`);
  }

  console.log("==> [2/5] Preparing clean webOS .ipk staging directory...");
  rmSync(stageDir, { recursive: true, force: true });
  mkdirSync(stageDir, { recursive: true });
  cpSync(distDir, stageDir, { recursive: true });

  console.log(`==> [3/5] Syncing appinfo.json version -> ${version} & auditing webOS invariants...`);
  const appInfoPath = resolve(stageDir, "appinfo.json");
  if (!existsSync(appInfoPath)) {
    throw new Error(`Missing required webOS manifest: ${appInfoPath}`);
  }
  const updatedAppInfoText = applyVersionToAppInfo(readFileSync(appInfoPath, "utf8"), version);
  writeFileSync(appInfoPath, updatedAppInfoText, "utf8");
  const appMeta = auditWebOsAppInfo(JSON.parse(updatedAppInfoText));

  for (const requiredFile of ["index.html", "appinfo.json", appMeta.icon, appMeta.largeIcon]) {
    const reqPath = resolve(stageDir, requiredFile);
    if (!existsSync(reqPath)) {
      throw new Error(`Missing required webOS asset in staged dist: ${requiredFile}`);
    }
  }

  const indexHtml = readFileSync(resolve(stageDir, "index.html"), "utf8");
  if (/type\s*=\s*["']module["']/i.test(indexHtml)) {
    throw new Error('Staged index.html still contains type="module" (unsafe for webOS file:// origin)');
  }

  console.log("==> [4/5] Building control.tar.gz and data.tar.gz...");
  const { dirs, files } = walkStagedFiles(stageDir);
  const appInstallRel = posix.join("usr/palm/applications", appMeta.id);
  const appInstallPrefix = "./" + appInstallRel;

  const dataTarEntries = [
    { name: "./usr", type: "dir" },
    { name: "./usr/palm", type: "dir" },
    { name: "./usr/palm/applications", type: "dir" },
    { name: appInstallPrefix, type: "dir" },
  ];

  for (const dirRel of dirs) {
    dataTarEntries.push({
      name: "./" + posix.join(appInstallRel, dirRel),
      type: "dir",
    });
  }

  let installedSizeBytes = 0;
  const dataEntryNames = [];
  for (const f of files) {
    const content = readFileSync(f.fullPath);
    installedSizeBytes += content.length;
    const tarPath = "./" + posix.join(appInstallRel, f.relPath);
    dataEntryNames.push(tarPath);
    dataTarEntries.push({
      name: tarPath,
      type: "file",
      content,
      mode: 0o644,
    });
  }

  const controlText = buildWebOsControlText(appMeta, installedSizeBytes);
  const controlTarGz = gzipSync(
    buildTarBuffer([
      {
        name: "./control",
        type: "file",
        content: Buffer.from(controlText, "utf8"),
        mode: 0o644,
      },
    ])
  );
  const dataTarGz = gzipSync(buildTarBuffer(dataTarEntries));
  const debianBinary = Buffer.from("2.0\n", "ascii");

  const ipkBuffer = buildArBuffer([
    { name: "debian-binary", content: debianBinary },
    { name: "control.tar.gz", content: controlTarGz },
    { name: "data.tar.gz", content: dataTarGz },
  ]);

  const outIpk = options.outIpk
    ? resolve(options.outIpk)
    : resolve(DEFAULT_RELEASE_DIR, `${appMeta.id}_${version}_all.ipk`);
  mkdirSync(dirname(outIpk), { recursive: true });
  writeFileSync(outIpk, ipkBuffer);

  const aliasIpk =
    options.aliasIpk === false
      ? null
      : options.aliasIpk
        ? resolve(options.aliasIpk)
        : options.outIpk
          ? null
          : DEFAULT_ALIAS_IPK;
  if (aliasIpk) {
    mkdirSync(dirname(aliasIpk), { recursive: true });
    copyFileSync(outIpk, aliasIpk);
  }

  const sizeKb = (statSync(outIpk).size / 1024).toFixed(1);
  console.log(`==> [5/5] Packaged LG webOS .ipk -> ${outIpk}`);
  console.log(`  App ID:  ${appMeta.id}`);
  console.log(`  Version: ${version}`);
  console.log(`  Entries: ${dataEntryNames.length}`);
  console.log(`  Size:    ${sizeKb} KB`);

  return {
    id: appMeta.id,
    version,
    outIpk,
    aliasIpk,
    installedSizeBytes,
    entryNames: dataEntryNames,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  packageWebOsIpk();
}
