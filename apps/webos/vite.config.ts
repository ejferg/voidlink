import { copyFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin, type ResolvedConfig } from "vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const coreSrcEntry = resolve(__dirname, "../../packages/core/src/index.ts");
const clientUiSrcEntry = resolve(__dirname, "../../packages/client-ui/src/index.ts");
const clientUiStylesEntry = resolve(
  __dirname,
  "../../packages/client-ui/src/cynthia-ui/styles.css"
);

/**
 * Ensures the Vite production output runs reliably from an LG webOS `.ipk`
 * `file://` origin on Chromium M79 (webOS 6) through Chromium M120+ (webOS 23–26):
 *  - Converts the bundled IIFE `<script type="module" crossorigin>` tag into a
 *    classic deferred `<script defer>` tag to prevent `file://` ES-module CORS blocks.
 *  - Strips `crossorigin` attributes from stylesheet links.
 *  - Copies `webos/appinfo.json`, `webos/icon.png` (80x80), and `webos/largeIcon.png`
 *    (130x130) into `dist/` so `dist/` is a self-contained webOS app root ready for
 *    `pnpm build:ipk` or `ares-package`.
 */
function webosCompatPlugin(): Plugin {
  let outDir = "dist";
  let rootDir = process.cwd();

  return {
    name: "cynthia-webos-compat",
    configResolved(config: ResolvedConfig) {
      outDir = config.build.outDir;
      rootDir = config.root;
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (!ctx.bundle) {
          return html;
        }
        return html
          .replace(
            /<script\s+type="module"\s+crossorigin\s+src="([^"]+)"><\/script>/g,
            '<script defer src="$1"></script>'
          )
          .replace(
            /<script\s+type="module"\s+src="([^"]+)"><\/script>/g,
            '<script defer src="$1"></script>'
          )
          .replace(
            /(<link\b[^>]*?)\s+crossorigin(?:\s*=\s*"[^"]*")?([^>]*>)/g,
            "$1$2"
          );
      },
    },
    closeBundle() {
      const distPath = resolve(rootDir, outDir);
      const webosDir = resolve(rootDir, "webos");
      for (const fileName of ["appinfo.json", "icon.png", "largeIcon.png", "splashBackground.png"]) {
        const src = resolve(webosDir, fileName);
        if (existsSync(src)) {
          copyFileSync(src, resolve(distPath, fileName));
        }
      }
    },
  };
}

const vibepolloTarget = (process.env.VIBEPOLLO_URL || "https://127.0.0.1:47990").replace(/\/+$/, "");

export default defineConfig({
  base: "./",
  publicDir: "public",
  resolve: {
    alias: {
      "@cynthia/client-ui/styles.css": clientUiStylesEntry,
      "@cynthia/client-ui": clientUiSrcEntry,
      "@cynthia/core": coreSrcEntry,
    },
  },
  define: {
    __VIBEPOLLO_DEV_PROXY__: JSON.stringify(Boolean(process.env.VIBEPOLLO_URL)),
  },
  server: {
    host: true,
    port: 5174,
    proxy: {
      "/vibepollo-api": {
        target: vibepolloTarget,
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/vibepollo-api/, "") || "/",
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq) => {
            proxyReq.removeHeader("origin");
            proxyReq.removeHeader("referer");
          });
        },
      },
    },
  },
  esbuild: {
    target: "chrome79",
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "chrome79",
    cssTarget: "chrome79",
    cssCodeSplit: false,
    cssMinify: "esbuild",
    minify: "esbuild",
    modulePreload: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        format: "iife",
        inlineDynamicImports: true,
        entryFileNames: "assets/app-[hash].js",
        chunkFileNames: "assets/chunk-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
  plugins: [webosCompatPlugin()],
});
