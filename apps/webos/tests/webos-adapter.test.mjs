import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { detectWebOsMode } from "../src/webos-env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

async function importWebOsAdapterModule() {
  const coreDistUrl = pathToFileURL(
    path.resolve(appDir, "../../packages/core/dist/index.js")
  ).href;
  const webosEnvUrl = pathToFileURL(path.join(appDir, "src/webos-env.js")).href;
  const stubClientUi =
    "data:text/javascript;base64," +
    Buffer.from(
      `export function createDefaultPlatformAdapter(ov){ return Object.assign({}, ov); }`,
      "utf8"
    ).toString("base64");

  const raw = fs.readFileSync(path.join(appDir, "src/webos-adapter.js"), "utf8");
  const rewritten = raw
    .replace(/from\s+["']@voidlink\/core["']/g, `from ${JSON.stringify(coreDistUrl)}`)
    .replace(/from\s+["']@voidlink\/client-ui["']/g, `from ${JSON.stringify(stubClientUi)}`)
    .replace(/from\s+["']\.\/webos-env\.js["']/g, `from ${JSON.stringify(webosEnvUrl)}`);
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

describe("@voidlink/webos PlatformAdapter (Back 461, Magic Remote, Luna subnet, device model)", () => {
  it("detects native webOS runtimes and ?webos=1 / ?webos=0 sessionStorage emulation", () => {
    const ss = createMemoryStorage();
    assert.equal(detectWebOsMode({ location: { search: "" } }, { userAgent: "Chrome/120" }, ss), false);
    assert.equal(
      detectWebOsMode({ PalmSystem: {}, location: { search: "" } }, { userAgent: "Chrome/94" }, ss),
      true
    );
    assert.equal(
      detectWebOsMode({ location: { search: "" } }, { userAgent: "Mozilla/5.0 Web0S; Linux/SmartTV" }, ss),
      true
    );
    assert.equal(
      detectWebOsMode({ location: { search: "?webos=1" } }, { userAgent: "Chrome/120" }, ss),
      true
    );
    assert.equal(
      detectWebOsMode({ location: { search: "" } }, { userAgent: "Chrome/120" }, ss),
      true
    );
    assert.equal(
      detectWebOsMode({ location: { search: "?webos=0" } }, { userAgent: "Chrome/120" }, ss),
      false
    );
  });

  it("handles LG webOS hardware Back key (461) and Magic Remote cursorStateChange events", async () => {
    const mod = await importWebOsAdapterModule();
    assert.equal(mod.WEBOS_BACK_KEYCODE, 461);
    assert.equal(mod.isWebOsBackKeyEvent({ keyCode: 461, key: "Unidentified" }), true);
    assert.equal(mod.isWebOsBackKeyEvent({ keyCode: 27, key: "Escape" }), true);
    assert.equal(mod.isWebOsBackKeyEvent({ keyCode: 0, key: "GoBack" }), true);
    assert.equal(mod.isWebOsBackKeyEvent({ keyCode: 13, key: "Enter" }), false);

    // Mock document EventTarget for cursorStateChange
    const listeners = new Map();
    const fakeDoc = {
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      removeEventListener(type, fn) {
        if (listeners.get(type) === fn) listeners.delete(type);
      },
    };
    const fakeWin = {
      PalmSystem: { cursor: { visibility: false } },
    };

    const seen = [];
    const unsubscribe = mod.subscribeWebOsCursorState((vis) => seen.push(vis), fakeDoc, fakeWin);
    assert.deepEqual(seen, [false]);

    listeners.get("cursorStateChange")({ detail: { visibility: true } });
    listeners.get("cursorStateChange")({ detail: { visibility: false } });
    assert.deepEqual(seen, [false, true, false]);

    unsubscribe();
    assert.equal(listeners.has("cursorStateChange"), false);
  });

  it("reads LG modelName (e.g. 32SR85U-W) from PalmSystem.deviceInfo and detects Luna subnet", async () => {
    const mod = await importWebOsAdapterModule();
    assert.equal(
      mod.readWebOsDeviceModel({
        PalmSystem: { deviceInfo: JSON.stringify({ modelName: "32SR85U-W", sdkVersion: "23.0.0" }) },
      }),
      "32SR85U-W"
    );

    const prevWindow = globalThis.window;
    try {
      // 1. webOS.service.request Luna connectionmanager
      globalThis.window = {
        webOS: {
          service: {
            request: (uri, opts) => {
              assert.equal(uri, "luna://com.webos.service.connectionmanager");
              assert.equal(opts.method, "getStatus");
              opts.onSuccess({
                wired: { state: "disconnected" },
                wifi: { state: "connected", ipAddress: "10.0.0.72", gateway: "10.0.0.1" },
              });
            },
          },
        },
      };
      assert.equal(await mod.detectWebOsLunaSubnet(300), "10.0.0");

      // 2. Native PalmServiceBridge fallback (no webOSTV.js required)
      globalThis.window = {
        PalmServiceBridge: class {
          call(uri) {
            assert.equal(uri, "luna://com.webos.service.connectionmanager/getStatus");
            this.onservicecallback(
              JSON.stringify({ wired: { ipAddress: "192.168.50.19", gateway: "192.168.50.1" } })
            );
          }
          cancel() {}
        },
      };
      assert.equal(await mod.detectWebOsLunaSubnet(300), "192.168.50");

      // 3. Hung Luna call times out cleanly to ""
      globalThis.window = {
        webOS: {
          service: {
            request: () => {},
          },
        },
      };
      assert.equal(await mod.detectWebOsLunaSubnet(30), "");

      // 4. Native exitApp delegates to webOS.platformBack()
      let platformBackCalled = false;
      globalThis.window = {
        webOS: {
          platformBack: () => {
            platformBackCalled = true;
          },
        },
        PalmSystem: { deviceInfo: JSON.stringify({ modelName: "32SR85U-W" }) },
      };
      const adapter = mod.createWebOsPlatformAdapter();
      assert.equal(adapter.getDeviceName(), "LG webOS (32SR85U-W)");
      assert.equal(adapter.exitApp(), true);
      assert.equal(platformBackCalled, true);
    } finally {
      if (prevWindow === undefined) {
        delete globalThis.window;
      } else {
        globalThis.window = prevWindow;
      }
    }
  });
});
