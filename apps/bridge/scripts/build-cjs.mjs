#!/usr/bin/env node
/**
 * Bundles `apps/bridge/vibepollo-lan-bridge.mjs` into a self-contained CommonJS
 * bundle at `apps/bridge/build/bridge.cjs` via `esbuild` (`platform: node`,
 * `target: node20`, `format: cjs`) ready for `@yao-pkg/pkg` or Node SEA.
 */

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(__dirname, "..");
const buildDir = resolve(appDir, "build");
const entryFile = resolve(appDir, "vibepollo-lan-bridge.mjs");
const outFile = resolve(buildDir, "bridge.cjs");

mkdirSync(buildDir, { recursive: true });

await build({
  entryPoints: [entryFile],
  outfile: outFile,
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  minify: false,
  sourcemap: false,
  logLevel: "info",
  define: {
    "import.meta.url": "undefined",
  },
});

console.log(`Bundled CJS bridge at ${outFile}`);
