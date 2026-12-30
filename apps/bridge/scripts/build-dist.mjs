#!/usr/bin/env node
/**
 * Produces a standalone, zero-dependency Windows distribution folder at
 * `apps/bridge/dist/` that can be copied straight onto a Windows Vibepollo PC
 * without needing pnpm, node_modules, or the rest of the monorepo.
 *
 * Preserves an already-built `VoidLink-Bridge-Windows-x64.exe` in `dist/` if present.
 */

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

console.log(`Built standalone Windows LAN bridge bundle at ${distDir}`);
