import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");

async function importBootstrapModules() {
  const coreDistUrl = pathToFileURL(
    path.resolve(appDir, "../../packages/core/dist/index.js")
  ).href;
  const hostStoreUrl = pathToFileURL(
    path.join(appDir, "src/transport/host-store.js")
  ).href;
  const bootstrapSrc = fs.readFileSync(
    path.join(appDir, "src/transport/bootstrap-host.js"),
    "utf8"
  );
  const rewritten = bootstrapSrc
    .replace(/from\s+["']@voidlink\/core["']/g, `from ${JSON.stringify(coreDistUrl)}`)
    .replace(/from\s+["']\.\/host-store\.js["']/g, `from ${JSON.stringify(hostStoreUrl)}`);
  const dataUrl =
    "data:text/javascript;base64," + Buffer.from(rewritten, "utf8").toString("base64");

  const [hostStoreMod, bootstrapMod] = await Promise.all([
    import(hostStoreUrl),
    import(dataUrl),
  ]);
  return { ...hostStoreMod, ...bootstrapMod };
}

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

describe("@voidlink/client-ui bootstrap-host.json non-destructive pre-pair hook", () => {
  it("silently ignores 404, missing file, network error, and invalid JSON", async () => {
    const { createHostStore, loadBootstrapHostFromUrl } = await importBootstrapModules();
    const storage = createMemoryStorage();
    const hostStore = createHostStore(storage);

    const res404 = await loadBootstrapHostFromUrl(hostStore, {
      fetch: async () => ({ ok: false, status: 404, text: async () => "Not Found" }),
    });
    assert.equal(res404.applied, false);
    assert.equal(res404.reason, "absent");
    assert.equal(hostStore.list().length, 0);

    const resNetErr = await loadBootstrapHostFromUrl(hostStore, {
      fetch: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    assert.equal(resNetErr.applied, false);
    assert.equal(resNetErr.reason, "absent");

    const resBadJson = await loadBootstrapHostFromUrl(hostStore, {
      fetch: async () => ({ ok: true, status: 200, text: async () => "{not-json" }),
    });
    assert.equal(resBadJson.applied, false);
    assert.equal(resBadJson.reason, "invalid-json");
    assert.equal(hostStore.list().length, 0);
  });

  it("inserts bootstrap host without touching unrelated hosts, settings, or profiles, and never logs secrets", async () => {
    const { BACKENDS, createHostStore, loadBootstrapHostFromUrl } = await importBootstrapModules();
    const storage = createMemoryStorage({
      voidlink_tizen_settings_v1: JSON.stringify({ resolution: "3840x2160", bitrateKbps: 80000 }),
      voidlink_gamepad_profiles_v1: JSON.stringify({ razer: { innerDeadzone: 0.06 } }),
    });
    const hostStore = createHostStore(storage);

    // Seed an existing unrelated user host
    hostStore.upsert({
      id: "user-other-pc",
      backend: BACKENDS.VIBEPOLLO_NATIVE,
      name: "Office PC",
      baseUrl: "http://10.0.0.99:47991",
      apiToken: "tok_office_existing",
    });

    const secretToken = "tok_super_secret_bootstrap_987654";
    const logged = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origErr = console.error;
    console.log = (...a) => logged.push(a.join(" "));
    console.warn = (...a) => logged.push(a.join(" "));
    console.error = (...a) => logged.push(a.join(" "));

    try {
      let fetchOptsSeen = null;
      const res = await loadBootstrapHostFromUrl(hostStore, {
        fetch: async (_url, opts) => {
          fetchOptsSeen = opts;
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                version: 1,
                id: "bootstrap-gaming-pc",
                name: "Gaming PC",
                backend: "vibepollo_native",
                baseUrl: "http://10.0.0.40:47991/",
                apiToken: secretToken,
                createdAt: "2026-12-30T11:30:00Z",
              }),
          };
        },
      });

      assert.equal(fetchOptsSeen.cache, "no-store");
      assert.equal(res.applied, true);
      assert.equal(res.action, "inserted");
      assert.equal(res.hostId, "bootstrap-gaming-pc");
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origErr;
    }

    // Secret must never appear in console logs
    assert.equal(logged.join("\n").includes(secretToken), false);

    // Unrelated host, settings, and profiles remain completely intact
    const hosts = hostStore.list();
    assert.equal(hosts.length, 2);
    const office = hosts.find((h) => h.id === "user-other-pc");
    const gaming = hosts.find((h) => h.id === "bootstrap-gaming-pc");
    assert.equal(office.apiToken, "tok_office_existing");
    assert.equal(gaming.baseUrl, "http://10.0.0.40:47991");
    assert.equal(gaming.apiToken, secretToken);
    assert.deepEqual(JSON.parse(storage.getItem("voidlink_tizen_settings_v1")), {
      resolution: "3840x2160",
      bitrateKbps: 80000,
    });
    assert.deepEqual(JSON.parse(storage.getItem("voidlink_gamepad_profiles_v1")), {
      razer: { innerDeadzone: 0.06 },
    });
  });

  it("refreshes matching unauthenticated host or same bootstrap ID, but preserves distinct authenticated user host", async () => {
    const { BACKENDS, createHostStore, applyBootstrapHost } = await importBootstrapModules();
    const storage = createMemoryStorage();
    const hostStore = createHostStore(storage);

    // 1. Existing unauthenticated host matching baseUrl gets refreshed with bootstrap token
    hostStore.upsert({
      id: "vp:http://10.0.0.40:47991",
      backend: BACKENDS.VIBEPOLLO_NATIVE,
      name: "Old Name",
      baseUrl: "http://10.0.0.40:47991",
      apiToken: "",
    });

    const refreshed = applyBootstrapHost(hostStore, {
      version: 1,
      id: "bootstrap-pc",
      name: "Gaming PC",
      backend: "vibepollo_native",
      baseUrl: "http://10.0.0.40:47991",
      apiToken: "tok_fresh_1",
    });
    assert.equal(refreshed.applied, true);
    assert.equal(refreshed.action, "updated");
    assert.equal(hostStore.list()[0].apiToken, "tok_fresh_1");
    assert.equal(hostStore.list()[0].name, "Gaming PC");

    // 2. Different bootstrap ID targeting same baseUrl does NOT overwrite already-authenticated user host
    const skipped = applyBootstrapHost(hostStore, {
      version: 1,
      id: "different-bootstrap-id",
      name: "Different Name",
      backend: "vibepollo_native",
      baseUrl: "http://10.0.0.40:47991",
      apiToken: "tok_should_not_overwrite",
    });
    assert.equal(skipped.applied, false);
    assert.equal(skipped.reason, "already-authenticated");
    assert.equal(hostStore.list()[0].apiToken, "tok_fresh_1");

    // 3. Matching same ID DOES rotate/refresh token & baseUrl
    const rotated = applyBootstrapHost(hostStore, {
      version: 1,
      id: "vp:http://10.0.0.40:47991",
      name: "Gaming PC Updated",
      backend: "vibepollo_native",
      baseUrl: "http://10.0.0.41:47991",
      apiToken: "tok_rotated_2",
    });
    assert.equal(rotated.applied, true);
    assert.equal(rotated.action, "updated");
    assert.equal(hostStore.list()[0].baseUrl, "http://10.0.0.41:47991");
    assert.equal(hostStore.list()[0].apiToken, "tok_rotated_2");
  });
});
