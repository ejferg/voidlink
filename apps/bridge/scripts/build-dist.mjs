#!/usr/bin/env node
/**
 * Produces a standalone, zero-dependency Windows distribution folder at
 * `apps/bridge/dist/` that can be copied straight onto a Windows Vibepollo PC
 * without needing pnpm, node_modules, or the rest of the monorepo.
 *
 * Also bundles the unsigned `CynthiaTizen.wgt` (+ `.sha256` & `.json` manifest)
 * into `apps/bridge/dist/assets/` when available so TV deployment works offline
 * out-of-the-box. Preserves an already-built `Cynthia-Bridge-Windows-x64.exe`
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

// Bundle Cynthia brand favicon, emblem, and self-hosted local .woff2 fonts into dist/assets/
const distAssetsDir = resolve(distDir, "assets");
mkdirSync(distAssetsDir, { recursive: true });
for (const brandAsset of ["favicon.ico", "emblem-transparent-512.png"]) {
  const srcAsset = resolve(appDir, "assets", brandAsset);
  if (existsSync(srcAsset)) {
    copyFileSync(srcAsset, resolve(distAssetsDir, brandAsset));
  }
}
const clientFontsDir = resolve(appDir, "../../packages/client-ui/src/cynthia-ui/fonts");
if (existsSync(clientFontsDir)) {
  const distFontsDir = resolve(distAssetsDir, "fonts");
  mkdirSync(distFontsDir, { recursive: true });
  for (const fontFile of readdirSync(clientFontsDir)) {
    if (fontFile.endsWith(".woff2")) {
      copyFileSync(resolve(clientFontsDir, fontFile), resolve(distFontsDir, fontFile));
    }
  }
}

// Optionally bundle unsigned CynthiaTizen.wgt into dist/assets/ for offline TV deployment
const wgtCandidates = [
  ...(process.env.CYNTHIA_WGT_PATH ? [resolve(process.env.CYNTHIA_WGT_PATH)] : []),
  resolve(appDir, "../tizen/release/CynthiaTizen.wgt"),
  resolve(appDir, "../tizen/CynthiaTizen.wgt"),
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
  const targetWgt = resolve(assetsDir, "CynthiaTizen.wgt");
  copyFileSync(sourceWgt, targetWgt);

  const wgtBuf = readFileSync(targetWgt);
  const sha256 = crypto.createHash("sha256").update(wgtBuf).digest("hex");
  const meta = inspectWgtMetadata(wgtBuf);

  writeFileSync(
    resolve(assetsDir, "CynthiaTizen.wgt.sha256"),
    `${sha256}  CynthiaTizen.wgt\n`,
    "utf8"
  );
  writeFileSync(
    resolve(assetsDir, "CynthiaTizen.wgt.json"),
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
    `Bundled offline CynthiaTizen.wgt v${meta.version} (${(wgtBuf.length / 1024).toFixed(1)} KB, sha256:${sha256.slice(0, 12)}…) into ${assetsDir}`
  );
} else {
  console.log(
    "Note: unsigned CynthiaTizen.wgt not found yet (run `pnpm build:wgt` before `pnpm build` to embed offline assets/CynthiaTizen.wgt)."
  );
}

// Optionally bundle CynthiaWebOS.ipk into dist/assets/ for offline LG webOS TV deployment
const webosReleaseDir = resolve(appDir, "../webos/release");
const webosReleaseIpks = existsSync(webosReleaseDir)
  ? readdirSync(webosReleaseDir)
      .filter((f) => f.endsWith(".ipk"))
      .sort()
      .reverse()
      .map((f) => resolve(webosReleaseDir, f))
  : [];
const ipkCandidates = [
  ...(process.env.CYNTHIA_IPK_PATH ? [resolve(process.env.CYNTHIA_IPK_PATH)] : []),
  ...webosReleaseIpks,
  resolve(appDir, "../webos/CynthiaWebOS.ipk"),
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
  const targetIpk = resolve(assetsDir, "CynthiaWebOS.ipk");
  copyFileSync(sourceIpk, targetIpk);

  const ipkBuf = readFileSync(targetIpk);
  const sha256 = crypto.createHash("sha256").update(ipkBuf).digest("hex");
  const meta = inspectIpkMetadata(ipkBuf);

  writeFileSync(
    resolve(assetsDir, "CynthiaWebOS.ipk.sha256"),
    `${sha256}  CynthiaWebOS.ipk\n`,
    "utf8"
  );
  writeFileSync(
    resolve(assetsDir, "CynthiaWebOS.ipk.json"),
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
    `Bundled offline CynthiaWebOS.ipk v${meta.version} (${(ipkBuf.length / 1024).toFixed(1)} KB, sha256:${sha256.slice(0, 12)}…) into ${assetsDir}`
  );
} else {
  console.log(
    "Note: CynthiaWebOS.ipk not found yet (run `pnpm build:ipk` before `pnpm build` to embed offline assets/CynthiaWebOS.ipk)."
  );
}

// Optionally bundle @cynthia/web static build into dist/play/ for Bridge /play route
const webDistDir = process.env.CYNTHIA_WEB_DIR
  ? resolve(process.env.CYNTHIA_WEB_DIR)
  : resolve(appDir, "../web/dist");
if (existsSync(resolve(webDistDir, "index.html"))) {
  const playTargetDir = resolve(distDir, "play");
  rmSync(playTargetDir, { recursive: true, force: true });
  cpSync(webDistDir, playTargetDir, { recursive: true });
  console.log(`Bundled @cynthia/web static client into ${playTargetDir} (served at /play/)`);
} else {
  console.log(
    "Note: @cynthia/web dist/ not found yet (run `pnpm build:web` before `pnpm build` to enable Bridge /play static bundle)."
  );
}

console.log(`Built standalone Windows LAN bridge bundle at ${distDir}`);
