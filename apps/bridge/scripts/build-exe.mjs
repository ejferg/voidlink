#!/usr/bin/env node
/**
 * Compiles `apps/bridge/build/bridge.cjs` into a standalone zero-Node Windows
 * x64 executable at `apps/bridge/dist/VoidLink-Bridge-Windows-x64.exe` using
 * `@yao-pkg/pkg` (`node20-win-x64`).
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(__dirname, "..");
const distDir = resolve(appDir, "dist");
const cjsBundle = resolve(appDir, "build/bridge.cjs");
const outExe = resolve(distDir, "VoidLink-Bridge-Windows-x64.exe");

// 1. Always refresh the CJS bundle first.
execFileSync(process.execPath, [resolve(__dirname, "build-cjs.mjs")], {
  cwd: appDir,
  stdio: "inherit",
});

mkdirSync(distDir, { recursive: true });

// 2. Locate local @yao-pkg/pkg binary from workspace node_modules.
const isWin = process.platform === "win32";
const binName = isWin ? "pkg.cmd" : "pkg";
const candidateBins = [
  resolve(appDir, "node_modules/.bin", binName),
  resolve(appDir, "../../node_modules/.bin", binName),
];
const pkgBin = candidateBins.find((p) => existsSync(p));
if (!pkgBin) {
  throw new Error("Could not find @yao-pkg/pkg binary. Run `pnpm install` at the workspace root first.");
}

// 3. Package standalone Windows x64 executable (Node 22 LTS runtime embedded).
const pkgTarget = process.env.PKG_TARGET || "node22-win-x64";
execFileSync(
  pkgBin,
  [
    cjsBundle,
    "--target",
    pkgTarget,
    "--output",
    outExe,
    "--compress",
    "GZip",
  ],
  {
    cwd: appDir,
    stdio: "inherit",
    shell: isWin,
  }
);

if (!existsSync(outExe)) {
  throw new Error(`Expected output binary not found: ${outExe}`);
}
const sizeMb = (statSync(outExe).size / (1024 * 1024)).toFixed(1);
console.log(`Built standalone Windows executable: ${outExe} (${sizeMb} MB)`);
