import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

async function importWebAdapterModule() {
  const stubClientUi =
    "data:text/javascript;base64," +
    Buffer.from(
      `export function createDefaultPlatformAdapter(ov){ return Object.assign({}, ov); }`,
      "utf8"
    ).toString("base64");

  const raw = fs.readFileSync(path.join(appDir, "src/web-adapter.js"), "utf8");
  const rewritten = raw.replace(
    /from\s+["']@voidlink\/client-ui["']/g,
    `from ${JSON.stringify(stubClientUi)}`
  );
  const dataUrl = "data:text/javascript;base64," + Buffer.from(rewritten, "utf8").toString("base64");
  return import(dataUrl);
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe("@voidlink/web PlatformAdapter & subpath-safe static bundle", () => {
  it("supports ?tv=1 / ?tv=0 override, browser/OS device naming, and Escape back key", async () => {
    const mod = await importWebAdapterModule();
    const ss = createMemoryStorage();

    assert.equal(mod.detectWebTvEmulation({ location: { search: "" } }, ss), false);
    assert.equal(mod.detectWebTvEmulation({ location: { search: "?tv=1" } }, ss), true);
    assert.equal(mod.detectWebTvEmulation({ location: { search: "" } }, ss), true);
    assert.equal(mod.detectWebTvEmulation({ location: { search: "?tv=0" } }, ss), false);

    assert.equal(
      mod.detectWebBrowserDeviceName({
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      }),
      "VoidLink Web (macOS Chrome)"
    );
    assert.equal(
      mod.detectWebBrowserDeviceName({
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0",
      }),
      "VoidLink Web (Windows Edge)"
    );

    assert.equal(mod.isWebBackKeyEvent({ keyCode: 27, key: "Escape" }), true);
    assert.equal(mod.isWebBackKeyEvent({ keyCode: 13, key: "Enter" }), false);

    const adapter = mod.createWebPlatformAdapter();
    assert.equal(adapter.id, "web");
    assert.equal(adapter.appName, "VoidLink");
    assert.equal(adapter.isTizenWebView(), false);
    assert.equal(adapter.getDefaultCodec(), "hevc");
  });

  it("emits relative ./ asset paths in dist/index.html so Bridge /play/ subpath works cleanly", () => {
    const distHtmlPath = path.join(appDir, "dist/index.html");
    if (!fs.existsSync(distHtmlPath)) return;
    const html = fs.readFileSync(distHtmlPath, "utf8");
    assert.ok(html.includes("./assets/"), "dist/index.html must reference relative ./assets/ URLs");
    assert.equal(
      /src="\/assets\//.test(html),
      false,
      "dist/index.html must not hardcode root-absolute /assets/ paths"
    );
  });
});
