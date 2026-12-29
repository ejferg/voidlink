import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

// Load lan-scanner helpers cleanly by evaluating against @voidlink/core dist
// so Node tests run without requiring a Vite transform server.
import * as core from "../../../packages/core/dist/index.js";

function loadScannerModuleSource() {
  const srcPath = path.join(appDir, "src/transport/lan-scanner.js");
  return fs.readFileSync(srcPath, "utf8");
}

async function importLanScannerWithCore() {
  const raw = loadScannerModuleSource();
  const coreDistUrl = pathToFileURL(
    path.resolve(appDir, "../../packages/core/dist/index.js")
  ).href;
  const rewritten = raw.replace(
    /from\s+["']@voidlink\/core["']/g,
    `from ${JSON.stringify(coreDistUrl)}`
  );
  const dataUrl = "data:text/javascript;base64," + Buffer.from(rewritten, "utf8").toString("base64");
  return import(dataUrl);
}

describe("@voidlink/tizen Scan LAN & Samsung $WEBAPIS / config.xml verification", () => {
  it("resolves 10.0.0 from mocked window.webapis.network.getIp() and falls back to getGateway()", async () => {
    const scanner = await importLanScannerWithCore();
    const prevWindow = globalThis.window;

    try {
      // 1. Direct getIp()
      globalThis.window = {
        webapis: {
          network: {
            getIp: () => "10.0.0.50",
            getGateway: () => "10.0.0.1",
          },
        },
      };
      assert.equal(scanner.detectTizenWebApisSubnet(), "10.0.0");

      // 2. getIp() returns 0.0.0.0 briefly -> falls back to getGateway()
      globalThis.window = {
        webapis: {
          network: {
            getIp: () => "0.0.0.0",
            getGateway: () => "10.0.0.1",
          },
        },
      };
      assert.equal(scanner.detectTizenWebApisSubnet(), "10.0.0");

      // 3. No webapis present -> returns empty string safely
      globalThis.window = {};
      assert.equal(scanner.detectTizenWebApisSubnet(), "");
    } finally {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
    }
  });

  it("extracts saved RFC1918 host subnets from voidlink_tizen_hosts_v1 and uses socket-safe defaults", async () => {
    const scanner = await importLanScannerWithCore();
    assert.equal(scanner.DEFAULT_CONCURRENCY, 16);
    assert.equal(scanner.DEFAULT_TIMEOUT_MS, 1100);

    const mockStorage = {
      getItem: (key) =>
        key === "voidlink_tizen_hosts_v1"
          ? JSON.stringify([
              { id: "1", baseUrl: "/vibepollo-api" },
              { id: "2", baseUrl: "https://100.105.175.6:47990" },
              { id: "3", baseUrl: "http://10.0.0.40:47991" },
            ])
          : null,
    };
    assert.deepEqual(scanner.detectSavedHostSubnets(mockStorage), ["10.0.0"]);

    const src = loadScannerModuleSource();
    assert.ok(src.includes('cache: "no-store"'), "probeBridgeHost should use cache: no-store");
    assert.ok(
      !/headers\s*:\s*\{\s*Accept/i.test(src),
      "probeBridgeHost must be a pure CORS-simple GET without custom headers"
    );
  });

  it("preserves $WEBAPIS/webapis/webapis.js in source & dist/index.html and Samsung network.public in config.xml", () => {
    const srcHtml = fs.readFileSync(path.join(appDir, "index.html"), "utf8");
    assert.ok(
      srcHtml.includes('<script type="text/javascript" src="$WEBAPIS/webapis/webapis.js"></script>'),
      "apps/tizen/index.html must include $WEBAPIS script tag"
    );

    const srcConfig = fs.readFileSync(path.join(appDir, "tizen/config.xml"), "utf8");
    assert.ok(
      srcConfig.includes('<tizen:privilege name="http://developer.samsung.com/privilege/network.public"/>'),
      "apps/tizen/tizen/config.xml must declare Samsung network.public privilege"
    );

    const distHtmlPath = path.join(appDir, "dist/index.html");
    const distConfigPath = path.join(appDir, "dist/config.xml");
    if (fs.existsSync(distHtmlPath) && fs.existsSync(distConfigPath)) {
      const distHtml = fs.readFileSync(distHtmlPath, "utf8");
      const distConfig = fs.readFileSync(distConfigPath, "utf8");
      assert.ok(
        distHtml.includes('src="$WEBAPIS/webapis/webapis.js"'),
        "dist/index.html must literally preserve src=\"$WEBAPIS/webapis/webapis.js\""
      );
      assert.ok(
        distConfig.includes("http://developer.samsung.com/privilege/network.public"),
        "dist/config.xml must contain Samsung network.public privilege"
      );
    }
  });
});
