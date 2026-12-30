/**
 * Zero-Dependency Unsigned `VoidLinkTizen.wgt` Locator & Metadata Inspector.
 *
 * Resolves the unsigned `.wgt` payload cleanly across:
 *  1. Explicit `overridePath` / `VOIDLINK_WGT_PATH`
 *  2. Bundled `assets/VoidLinkTizen.wgt` or `VoidLinkTizen.wgt` next to the bridge runtime
 *  3. Monorepo development outputs (`apps/tizen/release/VoidLinkTizen.wgt` / `apps/tizen/VoidLinkTizen.wgt`)
 */

import fs from "node:fs";
import path from "node:path";
import { readZipEntries } from "./wgt-signer.mjs";

/**
 * Parses widget `version` and `package` (`pkgId`) from `config.xml` inside a `.wgt` Buffer.
 * @param {Buffer} wgtBuffer
 * @returns {{ version: string, pkgId: string }}
 */
export function inspectWgtMetadata(wgtBuffer) {
  const entries = readZipEntries(wgtBuffer);
  const cfg = entries.find((e) => e.name === "config.xml");
  if (!cfg) {
    throw new Error("VoidLinkTizen.wgt is missing root config.xml.");
  }
  const xml = cfg.data.toString("utf8");
  const verMatch = xml.match(/<widget\b[^>]*?\bversion="([^"]+)"/);
  const pkgMatch = xml.match(/<tizen:application\b[^>]*?\bpackage="([^"]+)"/);
  return {
    version: verMatch ? verMatch[1].trim() : "unknown",
    pkgId: pkgMatch ? pkgMatch[1].trim() : "VdLnkTz001",
  };
}

/**
 * Locates the unsigned `VoidLinkTizen.wgt` file and reads its non-secret metadata.
 *
 * @param {{ runtimeDir: string, overridePath?: string }} options
 * @returns {{
 *   available: boolean,
 *   path: string | null,
 *   version: string | null,
 *   pkgId: string,
 *   byteLength: number,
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

  /** @type {string[]} */
  const candidates = [];
  if (explicit) {
    candidates.push(path.resolve(explicit));
  }
  candidates.push(
    path.join(runtimeDir, "assets", "VoidLinkTizen.wgt"),
    path.join(runtimeDir, "VoidLinkTizen.wgt"),
    path.resolve(runtimeDir, "..", "tizen", "release", "VoidLinkTizen.wgt"),
    path.resolve(runtimeDir, "..", "tizen", "VoidLinkTizen.wgt")
  );

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const stat = fs.statSync(candidate);
      if (!stat.isFile() || stat.size < 22) continue;
      const buf = fs.readFileSync(candidate);
      const meta = inspectWgtMetadata(buf);
      return {
        available: true,
        path: candidate,
        version: meta.version,
        pkgId: meta.pkgId,
        byteLength: stat.size,
        searchedPaths: candidates,
      };
    } catch (_err) {
      // Try next candidate
    }
  }

  return {
    available: false,
    path: null,
    version: null,
    pkgId: "VdLnkTz001",
    byteLength: 0,
    searchedPaths: candidates,
    reason:
      "Unsigned VoidLinkTizen.wgt not found. Run `pnpm build:wgt` or set VOIDLINK_WGT_PATH.",
  };
}
