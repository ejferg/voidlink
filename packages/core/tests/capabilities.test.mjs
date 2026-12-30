import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HIGH_BITRATE_NIC_THRESHOLD_KBPS,
  SELECTABLE_BITRATES_KBPS,
  findNearestBitrateIndex,
  getBitrateStepsKbps,
  getHostReadinessError,
  guardTizenResolutionFps,
  intersectVideoCodecs,
  normalizeVibepolloCapabilities,
  resolveEffectiveStreamCodec,
} from "../dist/index.js";

const LIVE_HOST_CAPS = {
  availability: { reason: "", state: "ready" },
  codecs: {
    av1: { hdr: false, supported: false },
    h264: { hdr: false, supported: true },
    hevc: { hdr: true, supported: true },
  },
  enabled: true,
  hdr_policy: "automatic",
  hdr_policy_allows: true,
  limits: {
    max_bitrate_kbps: 500000,
    max_dimension: 16384,
    max_fps: 1000,
    min_bitrate_kbps: 0,
    min_dimension: 64,
    min_fps: 1,
  },
};

describe("@voidlink/core Vibepollo capability normalization, codec intersection & guards", () => {
  it("normalizes live Vibepollo capabilities including limits, codecs, and 80-120 Mbps bitrates", () => {
    const norm = normalizeVibepolloCapabilities(LIVE_HOST_CAPS);
    assert.equal(norm.enabled, true);
    assert.deepEqual(norm.availability, { state: "ready", reason: "" });
    assert.deepEqual(norm.supportedCodecs, ["h264", "hevc"]);
    assert.deepEqual(norm.hdrCodecs, ["hevc"]);
    assert.equal(norm.codecs.av1.supported, false);
    assert.equal(norm.codecs.hevc.supported, true);
    assert.equal(norm.codecs.hevc.hdr, true);
    assert.equal(norm.limits.maxFps, 1000);
    assert.equal(norm.limits.maxBitrateKbps, 500000);
    assert.deepEqual(norm.bitratesKbps, Array.from(SELECTABLE_BITRATES_KBPS));
    assert.ok(norm.bitratesKbps.includes(80000));
    assert.ok(norm.bitratesKbps.includes(100000));
    assert.ok(norm.bitratesKbps.includes(120000));
    assert.equal(getHostReadinessError(norm), null);
  });

  it("intersects host x client codecs and falls back av1 -> hevc -> h264 with HDR safety", () => {
    const hostCaps = normalizeVibepolloCapabilities(LIVE_HOST_CAPS);

    // 1. AV1 requested on RTX 30-series host (av1.supported === false), client supports all -> auto-selects hevc
    const resHevc = resolveEffectiveStreamCodec(
      "av1",
      true,
      hostCaps,
      {
        h264: { supported: true, hdr: false },
        hevc: { supported: true, hdr: true },
        av1: { supported: true, hdr: true },
      },
      { isTizenWebView: false }
    );
    assert.equal(resHevc.codec, "hevc");
    assert.equal(resHevc.hdr, true);
    assert.equal(resHevc.fellBack, true);
    assert.equal(resHevc.intersection.byCodec.av1.caption, "Not supported by host GPU");

    // 2. AV1 requested when TV WebView only supports H.264 -> falls back to h264 and disables hdr
    const resH264 = resolveEffectiveStreamCodec(
      "av1",
      true,
      hostCaps,
      { h264: true, hevc: false, av1: false },
      { isTizenWebView: true, localHdrConfirmed: false }
    );
    assert.equal(resH264.codec, "h264");
    assert.equal(resH264.hdr, false);
    assert.equal(resH264.fellBack, true);
    assert.equal(resH264.intersection.byCodec.hevc.caption, "Not supported by TV");

    // 3. Tizen WebView keeps HDR disabled unless local 10-bit/HDR is explicitly confirmed
    const tizenNoHdr = resolveEffectiveStreamCodec(
      "hevc",
      true,
      hostCaps,
      { h264: true, hevc: { supported: true, hdr: true }, av1: false },
      { isTizenWebView: true, localHdrConfirmed: false }
    );
    assert.equal(tizenNoHdr.codec, "hevc");
    assert.equal(tizenNoHdr.hdr, false);

    const tizenConfirmedHdr = intersectVideoCodecs(
      hostCaps,
      { h264: true, hevc: { supported: true, hdr: true }, av1: false },
      { isTizenWebView: true, localHdrConfirmed: true }
    );
    assert.equal(tizenConfirmedHdr.byCodec.hevc.hdrSupported, true);
  });

  it("surfaces availability.reason when availability.state !== 'ready' or enabled === false", () => {
    const busyCaps = normalizeVibepolloCapabilities({
      enabled: true,
      availability: { state: "initializing", reason: "GPU encoder still initializing" },
    });
    assert.equal(getHostReadinessError(busyCaps), "GPU encoder still initializing");

    const disabledCaps = normalizeVibepolloCapabilities({
      enabled: false,
      availability: { state: "disabled", reason: "WebRTC disabled in Vibepollo config" },
    });
    assert.equal(getHostReadinessError(disabledCaps), "WebRTC disabled in Vibepollo config");

    const noReasonCaps = normalizeVibepolloCapabilities({
      enabled: true,
      availability: { state: "busy", reason: "" },
    });
    assert.match(getHostReadinessError(noReasonCaps) || "", /not ready.*busy/i);
  });

  it("enforces 4K60 guard on Tizen while permitting 120 FPS at 1080p/1440p", () => {
    const tizen4k120 = guardTizenResolutionFps(3840, 2160, 120, {
      isTizen: true,
      maxHostFps: 1000,
    });
    assert.equal(tizen4k120.fps, 60);
    assert.equal(tizen4k120.capped, true);
    assert.equal(tizen4k120.allow120Fps, false);
    assert.match(tizen4k120.reason, /4K streams max out at 60 FPS on Tizen WebRTC/i);

    const tizen1440p120 = guardTizenResolutionFps(2560, 1440, 120, {
      isTizen: true,
      maxHostFps: 1000,
    });
    assert.equal(tizen1440p120.fps, 120);
    assert.equal(tizen1440p120.capped, false);
    assert.equal(tizen1440p120.allow120Fps, true);

    const hostCapped60 = guardTizenResolutionFps(1920, 1080, 120, {
      isTizen: true,
      maxHostFps: 60,
    });
    assert.equal(hostCapped60.fps, 60);
    assert.equal(hostCapped60.capped, true);
    assert.equal(hostCapped60.allow120Fps, false);
  });

  it("clamps discrete bitrate steps by capabilities.bitratesKbps and maps nearest slider index", () => {
    const full = getBitrateStepsKbps(normalizeVibepolloCapabilities(LIVE_HOST_CAPS));
    assert.deepEqual(full, [10000, 15000, 20000, 25000, 30000, 40000, 50000, 60000, 80000, 100000, 120000]);
    assert.equal(full[findNearestBitrateIndex(full, 80000)], 80000);
    assert.equal(full[findNearestBitrateIndex(full, 100000)], 100000);
    assert.equal(full[findNearestBitrateIndex(full, 120000)], 120000);
    assert.ok(80000 > HIGH_BITRATE_NIC_THRESHOLD_KBPS);

    const capped60 = getBitrateStepsKbps({
      bitratesKbps: [10000, 20000, 40000, 60000],
      maxBitrateKbps: 60000,
    });
    assert.deepEqual(capped60, [10000, 15000, 20000, 25000, 30000, 40000, 50000, 60000]);
  });
});
