import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const coreSrcEntry = resolve(__dirname, "../../packages/core/src/index.ts");
const clientUiSrcEntry = resolve(__dirname, "../../packages/client-ui/src/index.ts");
const clientUiStylesEntry = resolve(
  __dirname,
  "../../packages/client-ui/src/cynthia-ui/styles.css"
);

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
    port: 5175,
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
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2020",
    cssCodeSplit: false,
    minify: "esbuild",
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        entryFileNames: "assets/app-[hash].js",
        chunkFileNames: "assets/chunk-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
