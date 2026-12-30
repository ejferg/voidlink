import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BOOTSTRAP_HOST_BACKEND,
  BOOTSTRAP_HOST_VERSION,
  createBootstrapHostPayload,
  createDeployProgressEvent,
  diagnoseSamsungTv,
  validateBootstrapHostPayload,
} from "../dist/index.js";

describe("@voidlink/core TV Deployer contracts & validators", () => {
  it("validates and normalizes valid bootstrap-host.json payloads and rejects malformed inputs", () => {
    const valid = validateBootstrapHostPayload({
      version: 1,
      id: " vp:http://10.0.0.40:47991 ",
      name: "  Gaming PC  ",
      backend: "vibepollo_native",
      baseUrl: "http://10.0.0.40:47991/",
      apiToken: " tok_secret_123 ",
      createdAt: "2026-12-30T11:30:00Z",
    });
    assert.deepEqual(valid, {
      version: BOOTSTRAP_HOST_VERSION,
      id: "vp:http://10.0.0.40:47991",
      name: "Gaming PC",
      backend: BOOTSTRAP_HOST_BACKEND,
      baseUrl: "http://10.0.0.40:47991",
      apiToken: "tok_secret_123",
      createdAt: "2026-12-30T11:30:00Z",
    });

    // Optional apiToken omitted when blank
    const noToken = validateBootstrapHostPayload({
      version: 1,
      id: "host-1",
      name: "Living Room PC",
      backend: "vibepollo_native",
      baseUrl: "https://pc.tailnet.ts.net:47990",
      apiToken: "   ",
    });
    assert.ok(noToken);
    assert.equal(noToken.apiToken, undefined);

    // Rejects wrong version, wrong backend, non-http scheme, missing fields
    assert.equal(validateBootstrapHostPayload(null), null);
    assert.equal(validateBootstrapHostPayload([]), null);
    assert.equal(
      validateBootstrapHostPayload({
        version: 2,
        id: "a",
        name: "PC",
        backend: "vibepollo_native",
        baseUrl: "http://10.0.0.40:47991",
      }),
      null
    );
    assert.equal(
      validateBootstrapHostPayload({
        version: 1,
        id: "a",
        name: "PC",
        backend: "ws-gateway",
        baseUrl: "http://10.0.0.40:47991",
      }),
      null
    );
    assert.equal(
      validateBootstrapHostPayload({
        version: 1,
        id: "a",
        name: "PC",
        backend: "vibepollo_native",
        baseUrl: "javascript:alert(1)",
      }),
      null
    );
    assert.equal(
      validateBootstrapHostPayload({
        version: 1,
        id: "",
        name: "PC",
        backend: "vibepollo_native",
        baseUrl: "http://10.0.0.40:47991",
      }),
      null
    );

    const built = createBootstrapHostPayload({
      id: "bootstrap-pc",
      name: "Desktop PC",
      baseUrl: "http://10.0.0.40:47991/",
      apiToken: "tok_abc",
    });
    assert.equal(built.version, 1);
    assert.equal(built.backend, "vibepollo_native");
    assert.equal(built.baseUrl, "http://10.0.0.40:47991");
    assert.ok(built.createdAt);
  });

  it("computes actionable Samsung TV Developer Mode diagnostics", () => {
    const devOff = diagnoseSamsungTv({
      ip: "10.0.0.55",
      developerMode: "off",
      sdbPortOpen: false,
      hostLanIps: ["10.0.0.40"],
    });
    assert.match(devOff || "", /Developer Mode is OFF/i);

    const ipMismatch = diagnoseSamsungTv({
      ip: "10.0.0.55",
      developerMode: "on",
      developerIp: "10.0.0.99",
      sdbPortOpen: false,
      hostLanIps: ["10.0.0.40"],
    });
    assert.match(ipMismatch || "", /10\.0\.0\.99.*does not match.*10\.0\.0\.40/i);

    const pendingReboot = diagnoseSamsungTv({
      ip: "10.0.0.55",
      developerMode: "on",
      developerIp: "10.0.0.40",
      sdbPortOpen: false,
      hostLanIps: ["10.0.0.40"],
    });
    assert.match(pendingReboot || "", /cold-reboot/i);

    const ready = diagnoseSamsungTv({
      ip: "10.0.0.55",
      developerMode: "on",
      developerIp: "10.0.0.40",
      sdbPortOpen: true,
      hostLanIps: ["10.0.0.40"],
    });
    assert.equal(ready, undefined);
  });

  it("clamps SdbDeployProgressEvent percentages to 0..100", () => {
    const low = createDeployProgressEvent("connecting", -15, "Connecting…");
    assert.equal(low.percent, 0);
    const high = createDeployProgressEvent("uploading", 142.4, "Uploading…", {
      bytesSent: 1000,
      totalBytes: 1000,
    });
    assert.equal(high.percent, 100);
    assert.equal(high.bytesSent, 1000);
  });
});
