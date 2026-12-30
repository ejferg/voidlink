/**
 * Zero-Dependency Unsigned `VoidLinkTizen.wgt` Locator, Semver Comparator,
 * Cache Directory Resolver & Metadata Inspector.
 *
 * Resolution precedence:
 *  1. Explicit `overridePath` / `VOIDLINK_WGT_PATH` (`source: "override"`)
 *  2. Verified downloaded cache (`<wgtCacheDir>/VoidLinkTizen.wgt`, `source: "cached-update"`)
 *     when newer than or equal to the bundled `.wgt` (or when no bundled `.wgt` exists)
 *  3. Bundled `assets/VoidLinkTizen.wgt` or `VoidLinkTizen.wgt` next to the bridge runtime (`source: "bundled"`)
 *  4. Monorepo development outputs (`apps/tizen/release/VoidLinkTizen.wgt` / `apps/tizen/VoidLinkTizen.wgt`, `source: "workspace"`)
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readZipEntries } from "./wgt-signer.mjs";

export const WGT_FILENAME = "VoidLinkTizen.wgt";
export const WGT_SHA256_FILENAME = "VoidLinkTizen.wgt.sha256";

/**
 * Compares two `X.Y.Z` (or `vX.Y.Z-rc.1`) semver strings.
 * Returns `1` if `a > b`, `-1` if `a < b`, or `0` if equal.
 *
 * @param {string | null | undefined} a
 * @param {string | null | undefined} b
 * @returns {-1 | 0 | 1}
 */
export function compareSemver(a, b) {
  /** @param {string | null | undefined} raw */
  const parse = (raw) => {
    const clean = String(raw || "")
      .trim()
      .replace(/^[vV]/, "")
      .split(/[-+]/)[0];
    const parts = clean.split(".").map((n) => Number.parseInt(n, 10));
    if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) {
      return [0, 0, 0];
    }
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

/**
 * Checks whether `dirPath` can be created and written to by the current process.
 * @param {string} dirPath
 * @returns {boolean}
 */
function isWritableDir(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o755 });
    const probe = path.join(dirPath, `.wgt-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probe, "ok");
    fs.rmSync(probe, { force: true });
    return true;
  } catch (_err) {
    return false;
  }
}

/**
 * Resolves the writable directory for verified GitHub Releases `.wgt` updates.
 * Priority: `overrideDir` -> `VOIDLINK_WGT_CACHE_DIR` -> `%ProgramData%\VoidLinkBridge\wgt`
 * (falling back to `%LOCALAPPDATA%\VoidLinkBridge\wgt` on Windows) or `~/.voidlink-bridge/wgt`.
 *
 * @param {string} [overrideDir]
 * @returns {string}
 */
export function resolveWgtCacheDir(overrideDir) {
  const explicit =
    (typeof overrideDir === "string" && overrideDir.trim()) ||
    (typeof process.env.VOIDLINK_WGT_CACHE_DIR === "string" &&
      process.env.VOIDLINK_WGT_CACHE_DIR.trim()) ||
    "";
  if (explicit) {
    return path.resolve(explicit);
  }

  if (process.platform === "win32") {
    const programData = process.env.ProgramData || process.env.ALLUSERSPROFILE || "C:\\ProgramData";
    const preferred = path.join(programData, "VoidLinkBridge", "wgt");
    if (isWritableDir(preferred)) {
      return preferred;
    }
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "VoidLinkBridge", "wgt");
  }

  return path.join(os.homedir(), ".voidlink-bridge", "wgt");
}

/**
 * Parses widget `version` and `package` (`pkgId`) from `config.xml` inside a `.wgt` Buffer,
 * and confirms `index.html` is present at the archive root.
 *
 * @param {Buffer} wgtBuffer
 * @returns {{ version: string, pkgId: string, entryNames: string[] }}
 */
export function inspectWgtMetadata(wgtBuffer) {
  const entries = readZipEntries(wgtBuffer);
  const entryNames = entries.map((e) => e.name);
  const cfg = entries.find((e) => e.name === "config.xml");
  if (!cfg) {
    throw new Error("VoidLinkTizen.wgt is missing root config.xml.");
  }
  if (!entries.some((e) => e.name === "index.html")) {
    throw new Error("VoidLinkTizen.wgt is missing root index.html.");
  }
  const xml = cfg.data.toString("utf8");
  const verMatch = xml.match(/<widget\b[^>]*?\bversion="([^"]+)"/);
  const pkgMatch = xml.match(/<tizen:application\b[^>]*?\bpackage="([^"]+)"/);
  return {
    version: verMatch ? verMatch[1].trim() : "0.0.0",
    pkgId: pkgMatch ? pkgMatch[1].trim() : "VdLnkTz001",
    entryNames,
  };
}

/**
 * @param {string} filePath
 * @param {"override" | "cached-update" | "bundled" | "workspace"} source
 */
function inspectCandidateFile(filePath, source) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 22) return null;
    const buf = fs.readFileSync(filePath);
    const meta = inspectWgtMetadata(buf);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    return {
      path: filePath,
      version: meta.version,
      pkgId: meta.pkgId,
      byteLength: stat.size,
      sha256,
      source,
    };
  } catch (_err) {
    return null;
  }
}

/**
 * Locates the active unsigned `VoidLinkTizen.wgt` file and reads its non-secret metadata.
 *
 * @param {{ runtimeDir: string, overridePath?: string, cacheDir?: string }} options
 * @returns {{
 *   available: boolean,
 *   path: string | null,
 *   version: string | null,
 *   pkgId: string,
 *   byteLength: number,
 *   sha256: string | null,
 *   source: "override" | "cached-update" | "bundled" | "workspace" | null,
 *   searchedPaths: string[],
 *   reason?: string,
 * }}
 */
export function resolveUnsignedWgtInfo(options) {
  const runtimeDir = options.runtimeDir || process.cwd();
  const explicit =
    (typeof options.overridePath === "string" && options.overridePath.trim()) ||
    (typeof process.env.VOIDLINK_WGT_PATH === "string" && process.env.VOIDLINK_WGT_PATH.trim()) ||
    "";
  const cacheDir = resolveWgtCacheDir(options.cacheDir);
  const cachedPath = path.join(cacheDir, WGT_FILENAME);

  /** @type {string[]} */
  const searchedPaths = [];

  // 1. Explicit override path always wins when configured
  if (explicit) {
    const resolvedExplicit = path.resolve(explicit);
    searchedPaths.push(resolvedExplicit);
    const found = inspectCandidateFile(resolvedExplicit, "override");
    if (found) {
      return {
        available: true,
        ...found,
        searchedPaths,
      };
    }
  }

  // 2. Inspect cached GitHub update vs. bundled assets/VoidLinkTizen.wgt
  searchedPaths.push(cachedPath);
  const cachedCandidate = inspectCandidateFile(cachedPath, "cached-update");

  const bundledPaths = [
    path.join(runtimeDir, "assets", WGT_FILENAME),
    path.join(runtimeDir, WGT_FILENAME),
  ];
  let bundledCandidate = null;
  for (const bp of bundledPaths) {
    searchedPaths.push(bp);
    if (!bundledCandidate) {
      bundledCandidate = inspectCandidateFile(bp, "bundled");
    }
  }

  // Prefer verified cached update if it is >= the bundled version; if user upgraded the
  // Windows installer to a newer bundled version, prefer the newer bundled .wgt automatically.
  if (cachedCandidate && bundledCandidate) {
    const winner =
      compareSemver(cachedCandidate.version, bundledCandidate.version) >= 0
        ? cachedCandidate
        : bundledCandidate;
    return {
      available: true,
      ...winner,
      searchedPaths,
    };
  }
  if (cachedCandidate) {
    return {
      available: true,
      ...cachedCandidate,
      searchedPaths,
    };
  }
  if (bundledCandidate) {
    return {
      available: true,
      ...bundledCandidate,
      searchedPaths,
    };
  }

  // 3. Monorepo dev fallback
  const workspacePaths = [
    path.resolve(runtimeDir, "..", "tizen", "release", WGT_FILENAME),
    path.resolve(runtimeDir, "..", "tizen", WGT_FILENAME),
  ];
  for (const wp of workspacePaths) {
    searchedPaths.push(wp);
    const found = inspectCandidateFile(wp, "workspace");
    if (found) {
      return {
        available: true,
        ...found,
        searchedPaths,
      };
    }
  }

  return {
    available: false,
    path: null,
    version: null,
    pkgId: "VdLnkTz001",
    byteLength: 0,
    sha256: null,
    source: null,
    searchedPaths,
    reason:
      "Unsigned VoidLinkTizen.wgt not found. Run `pnpm build:wgt` or click 'Check for .wgt Update'.",
  };
}
