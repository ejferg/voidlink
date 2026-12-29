import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COMMON_SUBNETS,
  PRIORITY_OCTETS,
  buildCandidateSubnetsFromHints,
  buildInterleavedPriorityIps,
} from "../dist/index.js";

describe("@voidlink/core LAN discovery priority octets & subnet hints", () => {
  it("covers contiguous DHCP pool 2..64 (including .40), 100..130, 150, 200..210, 250, 254, 1 without duplicates", () => {
    const seen = new Set(PRIORITY_OCTETS);
    assert.equal(seen.size, PRIORITY_OCTETS.length, "PRIORITY_OCTETS must not contain duplicates");
    for (let o = 2; o <= 64; o += 1) {
      assert.ok(seen.has(o), `Missing DHCP octet .${o}`);
    }
    for (let o = 100; o <= 130; o += 1) {
      assert.ok(seen.has(o), `Missing DHCP octet .${o}`);
    }
    for (let o = 200; o <= 210; o += 1) {
      assert.ok(seen.has(o), `Missing DHCP octet .${o}`);
    }
    assert.ok(seen.has(150));
    assert.ok(seen.has(250));
    assert.ok(seen.has(254));
    assert.ok(seen.has(1));
  });

  it("includes 10.0.0.40 early in buildInterleavedPriorityIps for 10.0.0", () => {
    const ips = buildInterleavedPriorityIps(["10.0.0", "192.168.1"]);
    assert.ok(ips.includes("10.0.0.40"), "10.0.0.40 must be included in priority sweep");
    const singleSubnetIps = buildInterleavedPriorityIps(["10.0.0"]);
    const idx40 = singleSubnetIps.indexOf("10.0.0.40");
    // At concurrency=16, index 38 falls in batch 3 (<350ms on LAN)
    assert.ok(idx40 >= 0 && idx40 < 48, `Expected 10.0.0.40 within first 3 batches, got index ${idx40}`);
  });

  it("prioritizes explicit RFC1918 hints ahead of COMMON_SUBNETS and ignores Tailscale/loopback", () => {
    const subnets = buildCandidateSubnetsFromHints([
      "100.105.175.6",
      "127.0.0.1",
      "http://10.0.0.40:47991",
    ]);
    assert.equal(subnets[0], "10.0.0");
    assert.ok(COMMON_SUBNETS.every((s) => subnets.includes(s)));
  });
});
