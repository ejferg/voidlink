#!/usr/bin/env node
/**
 * Produces a standalone, zero-dependency Windows distribution folder at
 * `apps/bridge/dist/` that can be copied straight onto a Windows Vibepollo PC
 * without needing pnpm, node_modules, or the rest of the monorepo.
 *
 * Also bundles the unsigned `VoidLinkTizen.wgt` (+ `.sha256` & `.json` manifest)
 * into `apps/bridge/dist/assets/` when available so TV deployment works offline
 * out-of-the-box. Preserves an already-built `VoidLink-Bridge-Windows-x64.exe`
 * in `dist/` if present.
 */

import crypto from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectIpkMetadata } from "../deployer/ipk-resolver.mjs";
import { inspectWgtMetadata } from "../deployer/wgt-resolver.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(__dirname, "..");
const distDir = resolve(appDir, "dist");

const filesToCopy = [
  "vibepollo-lan-bridge.mjs",
  "install-windows-lan-bridge.ps1",
  "uninstall-windows-lan-bridge.ps1",
  "README.txt",
  "deployer/index.mjs",
  "deployer/tv-discovery.mjs",
  "deployer/sdb-client.mjs",
  "deployer/wgt-signer.mjs",
  "deployer/cert-store.mjs",
  "deployer/wgt-resolver.mjs",
  "deployer/wgt-updater.mjs",
  "deployer/ipk-resolver.mjs",
  "deployer/webos-deployer.mjs",
  "deployer/admin-dashboard.mjs",
];

mkdirSync(distDir, { recursive: true });
mkdirSync(resolve(distDir, "deployer"), { recursive: true });

for (const name of filesToCopy) {
  const src = resolve(appDir, name);
  if (!existsSync(src)) {
    throw new Error(`Missing required LAN bridge asset: ${src}`);
  }
  copyFileSync(src, resolve(distDir, name));
}

// Optionally bundle unsigned VoidLinkTizen.wgt into dist/assets/ for offline TV deployment
const wgtCandidates = [
  ...(process.env.VOIDLINK_WGT_PATH ? [resolve(process.env.VOIDLINK_WGT_PATH)] : []),
  resolve(appDir, "../tizen/release/VoidLinkTizen.wgt"),
  resolve(appDir, "../tizen/VoidLinkTizen.wgt"),
];
const sourceWgt = wgtCandidates.find((p) => {
  try {
    return existsSync(p) && statSync(p).isFile() && statSync(p).size >= 22;
  } catch (_err) {
    return false;
  }
});

if (sourceWgt) {
  const assetsDir = resolve(distDir, "assets");
  mkdirSync(assetsDir, { recursive: true });
  const targetWgt = resolve(assetsDir, "VoidLinkTizen.wgt");
  copyFileSync(sourceWgt, targetWgt);

  const wgtBuf = readFileSync(targetWgt);
  const sha256 = crypto.createHash("sha256").update(wgtBuf).digest("hex");
  const meta = inspectWgtMetadata(wgtBuf);

  writeFileSync(
    resolve(assetsDir, "VoidLinkTizen.wgt.sha256"),
    `${sha256}  VoidLinkTizen.wgt\n`,
    "utf8"
  );
  writeFileSync(
    resolve(assetsDir, "VoidLinkTizen.wgt.json"),
    JSON.stringify(
      {
        version: meta.version,
        pkgId: meta.pkgId,
        sha256,
        byteLength: wgtBuf.length,
        bundledAt: new Date().toISOString(),
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
  console.log(
    `Bundled offline VoidLinkTizen.wgt v${meta.version} (${(wgtBuf.length / 1024).toFixed(1)} KB, sha256:${sha256.slice(0, 12)}…) into ${assetsDir}`
  );
} else {
  console.log(
    "Note: unsigned VoidLinkTizen.wgt not found yet (run `pnpm build:wgt` before `pnpm build` to embed offline assets/VoidLinkTizen.wgt)."
  );
}

// Optionally bundle VoidLinkWebOS.ipk into dist/assets/ for offline LG webOS TV deployment
const webosReleaseDir = resolve(appDir, "../webos/release");
const webosReleaseIpks = existsSync(webosReleaseDir)
  ? readdirSync(webosReleaseDir)
      .filter((f) => f.endsWith(".ipk"))
      .sort()
      .reverse()
      .map((f) => resolve(webosReleaseDir, f))
  : [];
const ipkCandidates = [
  ...(process.env.VOIDLINK_IPK_PATH ? [resolve(process.env.VOIDLINK_IPK_PATH)] : []),
  ...webosReleaseIpks,
  resolve(appDir, "../webos/VoidLinkWebOS.ipk"),
];
const sourceIpk = ipkCandidates.find((p) => {
  try {
    return existsSync(p) && statSync(p).isFile() && statSync(p).size >= 68;
  } catch (_err) {
    return false;
  }
});

if (sourceIpk) {
  const assetsDir = resolve(distDir, "assets");
  mkdirSync(assetsDir, { recursive: true });
  const targetIpk = resolve(assetsDir, "VoidLinkWebOS.ipk");
  copyFileSync(sourceIpk, targetIpk);

  const ipkBuf = readFileSync(targetIpk);
  const sha256 = crypto.createHash("sha256").update(ipkBuf).digest("hex");
  const meta = inspectIpkMetadata(ipkBuf);

  writeFileSync(
    resolve(assetsDir, "VoidLinkWebOS.ipk.sha256"),
    `${sha256}  VoidLinkWebOS.ipk\n`,
    "utf8"
  );
  writeFileSync(
    resolve(assetsDir, "VoidLinkWebOS.ipk.json"),
    JSON.stringify(
      {
        version: meta.version,
        appId: meta.appId,
        sha256,
        byteLength: ipkBuf.length,
        bundledAt: new Date().toISOString(),
      },
      null,
      2
    ) + "\n",
    "utf8"
  );
  console.log(
    `Bundled offline VoidLinkWebOS.ipk v${meta.version} (${(ipkBuf.length / 1024).toFixed(1)} KB, sha256:${sha256.slice(0, 12)}…) into ${assetsDir}`
  );
} else {
  console.log(
    "Note: VoidLinkWebOS.ipk not found yet (run `pnpm build:ipk` before `pnpm build` to embed offline assets/VoidLinkWebOS.ipk)."
  );
}

// Optionally bundle @voidlink/web static build into dist/play/ for Bridge /play route
const webDistDir = process.env.VOIDLINK_WEB_DIR
  ? resolve(process.env.VOIDLINK_WEB_DIR)
  : resolve(appDir, "../web/dist");
if (existsSync(resolve(webDistDir, "index.html"))) {
  const playTargetDir = resolve(distDir, "play");
  rmSync(playTargetDir, { recursive: true, force: true });
  cpSync(webDistDir, playTargetDir, { recursive: true });
  console.log(`Bundled @voidlink/web static client into ${playTargetDir} (served at /play/)`);
} else {
  console.log(
    "Note: @voidlink/web dist/ not found yet (run `pnpm build:web` before `pnpm build` to enable Bridge /play static bundle)."
  );
}

console.log(`Built standalone Windows LAN bridge bundle at ${distDir}`);
