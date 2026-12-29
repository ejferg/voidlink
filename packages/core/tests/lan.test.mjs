import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COMMON_SUBNETS,
  PRIORITY_OCTETS,
  buildCandidateSubnetsFromHints,
  buildInterleavedPriorityIps,
} from "../dist/index.js";

describe("@voidlink/core LAN discovery priority octets & subnet hints", () => {
  it("covers contiguous 1..64 (including .40) plus 100..110, 115, 120, 128, 150, 200, 201, 202, 210, 250, 254 without duplicates", () => {
    const seen = new Set(PRIORITY_OCTETS);
    assert.equal(seen.size, PRIORITY_OCTETS.length, "PRIORITY_OCTETS must not contain duplicates");
    for (let o = 1; o <= 64; o += 1) {
      assert.ok(seen.has(o), `Missing contiguous octet .${o}`);
    }
    for (let o = 100; o <= 110; o += 1) {
      assert.ok(seen.has(o), `Missing DHCP octet .${o}`);
    }
    for (const o of [115, 120, 128, 150, 200, 201, 202, 210, 250, 254]) {
      assert.ok(seen.has(o), `Missing high octet .${o}`);
    }
    assert.ok(seen.has(40), "Octet 40 must be present in PRIORITY_OCTETS");
  });

  it("includes 10.0.0.40 in buildInterleavedPriorityIps for ['10.0.0', '192.168.1']", () => {
    const ips = buildInterleavedPriorityIps(["10.0.0", "192.168.1"]);
    assert.ok(ips.includes("10.0.0.40"), "10.0.0.40 must be included in priority sweep");
    const singleSubnetIps = buildInterleavedPriorityIps(["10.0.0"]);
    assert.equal(singleSubnetIps[39], "10.0.0.40");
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
