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
 * Ensures the Vite production output runs reliably from a Tizen .wgt file://
 * origin on Chromium M80–M85 (Tizen 6.5) through Chromium M108+ (Tizen 8–10):
 *  - Converts the bundled IIFE <script type="module" crossorigin> tag into a
 *    classic deferred <script defer> tag to avoid file:// ES-module CORS blocks.
 *  - Strips crossorigin attributes from stylesheet links.
 *  - Copies tizen/config.xml and tizen/icon.png into dist/ so dist/ is a
 *    self-contained Tizen web application root ready for `tizen build-web` / `.wgt`.
 */
function tizenCompatPlugin(): Plugin {
  let outDir = "dist";
  let rootDir = process.cwd();

  return {
    name: "cynthia-tizen-compat",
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
          )
          .replace(
            /src="(?:\.\/)?\$WEBAPIS\/webapis\/webapis\.js"/g,
            'src="$WEBAPIS/webapis/webapis.js"'
          );
      },
    },
    closeBundle() {
      const distPath = resolve(rootDir, outDir);
      const tizenDir = resolve(rootDir, "tizen");
      for (const fileName of ["config.xml", "icon.png", "splash-1920x1080.png"]) {
        const src = resolve(tizenDir, fileName);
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
    port: 5173,
    proxy: {
      "/vibepollo-api": {
        target: vibepolloTarget,
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/vibepollo-api/, "") || "/",
        configure: (proxy) => {
          proxy.on("proxyReq", (proxyReq) => {
            // Strip browser Origin/Referer so Vibepollo's CSRF origin check
            // never rejects dev-proxied requests while still allowing X-CSRF-Token.
            proxyReq.removeHeader("origin");
            proxyReq.removeHeader("referer");
          });
        },
      },
    },
  },
  esbuild: {
    target: "chrome80",
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "chrome80",
    cssTarget: "chrome80",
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
  plugins: [tizenCompatPlugin()],
});
