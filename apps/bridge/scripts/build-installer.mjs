#!/usr/bin/env node
/**
 * Compiles `apps/bridge/installer/VoidLink-Bridge.iss` via Inno Setup 6 (`ISCC.exe`)
 * into a single-file Windows Setup Wizard at
 * `apps/bridge/dist/VoidLink-Bridge-Setup-x64.exe`.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(__dirname, "..");
const distDir = resolve(appDir, "dist");
const pkgJsonPath = resolve(appDir, "package.json");
const issPath = resolve(appDir, "installer/VoidLink-Bridge.iss");
const standaloneExe = resolve(distDir, "VoidLink-Bridge-Windows-x64.exe");
const setupExe = resolve(distDir, "VoidLink-Bridge-Setup-x64.exe");

/** @returns {string} */
function readPackageVersion() {
  const releaseVersion = typeof process.env.RELEASE_VERSION === "string"
    ? process.env.RELEASE_VERSION.trim().replace(/^[vV]/, "")
    : "";
  if (releaseVersion) {
    return releaseVersion;
  }
  const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
  return typeof pkg.version === "string" && pkg.version.trim() ? pkg.version.trim() : "0.1.0";
}

/** @returns {string | null} */
function findIsccBinary() {
  const candidates = [];
  if (process.env.ISCC_PATH && process.env.ISCC_PATH.trim()) {
    candidates.push(process.env.ISCC_PATH.trim());
  }
  if (process.platform === "win32") {
    candidates.push(
      "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe",
      "C:\\Program Files\\Inno Setup 6\\ISCC.exe"
    );
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  // Probe PATH (`where ISCC.exe` on Windows, `which iscc` on Unix/Wine)
  const probeCmd = process.platform === "win32" ? "where" : "which";
  const probeArg = process.platform === "win32" ? "ISCC.exe" : "iscc";
  try {
    const out = execFileSync(probeCmd, [probeArg], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const first = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => Boolean(line));
    if (first && existsSync(first)) {
      return first;
    }
  } catch (_err) {}

  return null;
}

// 1. Ensure dist scripts/README & offline assets/VoidLinkTizen.wgt exist, and build standalone .exe if missing.
const bundledWgt = resolve(distDir, "assets/VoidLinkTizen.wgt");
const unsignedPackager = resolve(appDir, "../tizen/scripts/package-unsigned-wgt.mjs");
const workspaceReleaseWgt = resolve(appDir, "../tizen/release/VoidLinkTizen.wgt");
const workspaceLocalWgt = resolve(appDir, "../tizen/VoidLinkTizen.wgt");

if (!existsSync(workspaceReleaseWgt) && !existsSync(workspaceLocalWgt) && !process.env.VOIDLINK_WGT_PATH) {
  if (existsSync(unsignedPackager)) {
    console.log("Unsigned VoidLinkTizen.wgt missing — building @voidlink/tizen unsigned .wgt first...");
    execFileSync(process.execPath, [unsignedPackager], {
      cwd: resolve(appDir, "../tizen"),
      stdio: "inherit",
    });
  }
}

execFileSync(process.execPath, [resolve(__dirname, "build-dist.mjs")], {
  cwd: appDir,
  stdio: "inherit",
});

if (!existsSync(bundledWgt)) {
  throw new Error(
    `Expected offline VoidLinkTizen.wgt asset not found at ${bundledWgt}. Run \`pnpm build:wgt:unsigned\` first.`
  );
}

if (!existsSync(standaloneExe)) {
  console.log("Standalone executable missing — running build:exe first...");
  execFileSync(process.execPath, [resolve(__dirname, "build-exe.mjs")], {
    cwd: appDir,
    stdio: "inherit",
  });
}

// 2. Locate Inno Setup 6 Compiler (ISCC.exe).
const isccBin = findIsccBinary();
if (!isccBin) {
  console.error(
    [
      "Inno Setup 6 compiler (ISCC.exe) was not found on this machine.",
      "  - On Windows: install Inno Setup 6 (https://jrsoftware.org/isinfo.php) or set ISCC_PATH.",
      "  - On macOS/Linux: push to GitHub or trigger the 'VoidLink CI & Release' workflow on windows-latest.",
    ].join("\n")
  );
  process.exit(1);
}

// 3. Compile VoidLink-Bridge-Setup-x64.exe with dynamic package version.
const version = readPackageVersion();
console.log(`Compiling VoidLink-Bridge-Setup-x64.exe (version ${version}) using ${isccBin}...`);
execFileSync(isccBin, [`/DMyAppVersion=${version}`, `/O${distDir}`, issPath], {
  cwd: appDir,
  stdio: "inherit",
});

if (!existsSync(setupExe)) {
  throw new Error(`Expected setup installer not found: ${setupExe}`);
}
const sizeMb = (statSync(setupExe).size / (1024 * 1024)).toFixed(1);
console.log(`Built single-file Windows Setup Wizard: ${setupExe} (${sizeMb} MB)`);
