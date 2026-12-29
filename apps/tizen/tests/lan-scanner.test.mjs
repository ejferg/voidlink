import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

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

describe("@voidlink/tizen Scan LAN dual-stack IPv4 detection & socket-safe sweep", () => {
  it("extracts 10.0.0 from getGateway() when getIp() returns IPv6 fe80::1 or 0.0.0.0", async () => {
    const scanner = await importLanScannerWithCore();
    const prevWindow = globalThis.window;

    try {
      // 1. Dual-stack IPv6 returned by getIp() -> falls back to IPv4 getGateway()
      globalThis.window = {
        webapis: {
          network: {
            getIp: () => "fe80::1",
            getGateway: () => "10.0.0.1",
          },
        },
      };
      assert.equal(scanner.detectTizenWebApisSubnet(), "10.0.0");

      // 2. Direct IPv4 getIp()
      globalThis.window = {
        webapis: {
          network: {
            getIp: () => "10.0.0.50",
            getGateway: () => "10.0.0.1",
          },
        },
      };
      assert.equal(scanner.detectTizenWebApisSubnet(), "10.0.0");

      // 3. getIp() returns 0.0.0.0 briefly -> falls back to getGateway()
      globalThis.window = {
        webapis: {
          network: {
            getIp: () => "0.0.0.0",
            getGateway: () => "10.0.0.1",
          },
        },
      };
      assert.equal(scanner.detectTizenWebApisSubnet(), "10.0.0");

      // 4. No webapis present -> returns empty string safely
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

  it("falls back to async tizen.systeminfo WIFI_NETWORK / ETHERNET_NETWORK with 400ms guard", async () => {
    const scanner = await importLanScannerWithCore();
    const prevWindow = globalThis.window;

    try {
      globalThis.window = {
        tizen: {
          systeminfo: {
            getPropertyValue: (prop, onSuccess, onError) => {
              if (prop === "WIFI_NETWORK") {
                onError(new Error("Disconnected"));
              } else if (prop === "ETHERNET_NETWORK") {
                onSuccess({ ipAddress: "10.0.0.50" });
              }
            },
          },
        },
      };
      const sub = await scanner.detectTizenSystemInfoSubnet(400);
      assert.equal(sub, "10.0.0");

      // Hung systeminfo call resolves "" cleanly within timeout
      globalThis.window = {
        tizen: {
          systeminfo: {
            getPropertyValue: () => {},
          },
        },
      };
      const timedOut = await scanner.detectTizenSystemInfoSubnet(30);
      assert.equal(timedOut, "");
    } finally {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
    }
  });

  it("probes 10.0.0.40 during initial priority pass even when typedHint has stale 192.168.1.100", async () => {
    const scanner = await importLanScannerWithCore();
    assert.equal(scanner.DEFAULT_CONCURRENCY, 10);
    assert.equal(scanner.DEFAULT_TIMEOUT_MS, 1200);
    assert.equal(scanner.INTER_SUBNET_BREATHER_MS, 180);

    const prevWindow = globalThis.window;
    const prevFetch = globalThis.fetch;
    const probedUrls = [];
    let sawCustomHeaders = false;

    try {
      globalThis.window = { location: { hostname: "localhost" } };
      globalThis.fetch = async (url, opts) => {
        probedUrls.push(String(url));
        if (opts && opts.headers) {
          sawCustomHeaders = true;
        }
        if (url === "http://10.0.0.40:47991/vibepollo-bridge/ping") {
          return {
            ok: true,
            json: async () => ({ vibepollo: true, hostname: "GAMING-PC", port: 47991 }),
          };
        }
        throw new Error("ECONNREFUSED");
      };

      const found = await scanner.scanLanForVibepolloBridge({
        typedHint: "http://192.168.1.100:47991",
        skipWebRtcDetect: true,
        skipSystemInfoDetect: true,
        breatherMs: 0,
      });

      assert.deepEqual(found, {
        ip: "10.0.0.40",
        hostname: "GAMING-PC",
        port: 47991,
        baseUrl: "http://10.0.0.40:47991",
      });
      assert.equal(sawCustomHeaders, false, "probeBridgeHost must omit custom headers");

      // Must NOT have exhausted 192.168.1.1..254 before discovering 10.0.0.40
      const probes192 = probedUrls.filter((u) => u.includes("http://192.168.1."));
      assert.ok(
        probes192.length < 100,
        `Expected interleaved priority pass to find 10.0.0.40 before sweeping 192.168.1.1..254, but ran ${probes192.length} 192.168.1.x probes`
      );
    } finally {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
      globalThis.fetch = prevFetch;
    }
  });

  it("preserves $WEBAPIS/webapis/webapis.js in dist/index.html and Samsung + system privileges in config.xml", () => {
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
    assert.ok(
      srcConfig.includes('<tizen:privilege name="http://tizen.org/privilege/system"/>'),
      "apps/tizen/tizen/config.xml must declare http://tizen.org/privilege/system privilege"
    );

    const distHtmlPath = path.join(appDir, "dist/index.html");
    const distConfigPath = path.join(appDir, "dist/config.xml");
    if (fs.existsSync(distHtmlPath) && fs.existsSync(distConfigPath)) {
      const distHtml = fs.readFileSync(distHtmlPath, "utf8");
      const distConfig = fs.readFileSync(distConfigPath, "utf8");
      assert.ok(
        distHtml.includes('src="$WEBAPIS/webapis/webapis.js"'),
        'dist/index.html must literally preserve src="$WEBAPIS/webapis/webapis.js"'
      );
      assert.ok(
        distConfig.includes("http://developer.samsung.com/privilege/network.public"),
        "dist/config.xml must contain Samsung network.public privilege"
      );
      assert.ok(
        distConfig.includes("http://tizen.org/privilege/system"),
        "dist/config.xml must contain http://tizen.org/privilege/system privilege"
      );
    }
  });
});
