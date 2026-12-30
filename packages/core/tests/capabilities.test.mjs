import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HIGH_BITRATE_NIC_HINT,
  HIGH_BITRATE_NIC_THRESHOLD_KBPS,
  SELECTABLE_BITRATES_KBPS,
  TIZEN_HEVC_UNSUPPORTED_CAPTION,
  TIZEN_HIGH_RES_FPS_HINT,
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

    // Tizen normalization defaults videoModes to H.264 and caps 1440p/4K frameRates to <= 60
    const tizenNorm = normalizeVibepolloCapabilities(LIVE_HOST_CAPS, { isTizenWebView: true });
    const mode720 = tizenNorm.videoModes.find((m) => m.width === 1280 && m.height === 720);
    const mode1080 = tizenNorm.videoModes.find((m) => m.width === 1920 && m.height === 1080);
    const mode1440 = tizenNorm.videoModes.find((m) => m.width === 2560 && m.height === 1440);
    const mode4k = tizenNorm.videoModes.find((m) => m.width === 3840 && m.height === 2160);
    assert.equal(mode720.defaultCodec, "h264");
    assert.equal(mode1080.defaultCodec, "h264");
    assert.equal(mode1440.defaultCodec, "h264");
    assert.equal(mode4k.defaultCodec, "h264");
    assert.ok(mode4k.codecs.includes("h264"));
    assert.deepEqual(mode720.frameRates, [30, 60, 90, 120]);
    assert.deepEqual(mode1080.frameRates, [30, 60, 90, 120]);
    assert.deepEqual(mode1440.frameRates, [30, 60]);
    assert.deepEqual(mode4k.frameRates, [30, 60]);
  });

  it("intersects host x client codecs, enforces H.264 safe fast-path on Tizen, and preserves non-Tizen HEVC/AV1", () => {
    const hostCaps = normalizeVibepolloCapabilities(LIVE_HOST_CAPS);

    // 1. Non-Tizen: AV1 requested on RTX 30-series host (av1.supported === false), client supports all -> auto-selects hevc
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

    // 2. Tizen WebView: AV1 fallback steps directly to h264 even when host & TV SDP advertise HEVC
    const resTizenAv1 = resolveEffectiveStreamCodec(
      "av1",
      true,
      hostCaps,
      { h264: true, hevc: { supported: true, hdr: true }, av1: false },
      { isTizenWebView: true, localHdrConfirmed: false }
    );
    assert.equal(resTizenAv1.codec, "h264");
    assert.equal(resTizenAv1.hdr, false);
    assert.equal(resTizenAv1.fellBack, true);
    assert.equal(resTizenAv1.intersection.byCodec.hevc.supported, false);
    assert.equal(resTizenAv1.intersection.byCodec.hevc.caption, TIZEN_HEVC_UNSUPPORTED_CAPTION);

    // 3. Tizen WebView: saved HEVC profile auto-heals to h264 (preventing WebView black screen)
    const tizenHevcHeal = resolveEffectiveStreamCodec(
      "hevc",
      true,
      hostCaps,
      { h264: true, hevc: { supported: true, hdr: true }, av1: false },
      { isTizenWebView: true, localHdrConfirmed: true }
    );
    assert.equal(tizenHevcHeal.codec, "h264");
    assert.equal(tizenHevcHeal.hdr, false);
    assert.equal(tizenHevcHeal.fellBack, true);
    assert.equal(tizenHevcHeal.intersection.byCodec.hevc.supported, false);
    assert.equal(tizenHevcHeal.intersection.byCodec.hevc.caption, "Unsupported by Tizen WebRTC decoder");

    // 4. Tizen WebView HDR gate still requires explicit local 10-bit confirmation for supported codecs
    const av1HostCaps = normalizeVibepolloCapabilities({
      ...LIVE_HOST_CAPS,
      codecs: {
        h264: { supported: true, hdr: false },
        hevc: { supported: true, hdr: true },
        av1: { supported: true, hdr: true },
      },
    });
    const tizenAv1NoHdr = intersectVideoCodecs(
      av1HostCaps,
      { h264: true, hevc: true, av1: { supported: true, hdr: true } },
      { isTizenWebView: true, localHdrConfirmed: false }
    );
    assert.equal(tizenAv1NoHdr.byCodec.av1.hdrSupported, false);

    const tizenAv1ConfirmedHdr = intersectVideoCodecs(
      av1HostCaps,
      { h264: true, hevc: true, av1: { supported: true, hdr: true } },
      { isTizenWebView: true, localHdrConfirmed: true }
    );
    assert.equal(tizenAv1ConfirmedHdr.byCodec.av1.hdrSupported, true);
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

  it("enforces <=1080p 120 FPS guard on Tizen (capping 1440p and 4K at 60 FPS) while keeping 720p/1080p at 90/120 FPS", () => {
    const tizen4k120 = guardTizenResolutionFps(3840, 2160, 120, {
      isTizen: true,
      maxHostFps: 1000,
    });
    assert.equal(tizen4k120.fps, 60);
    assert.equal(tizen4k120.capped, true);
    assert.equal(tizen4k120.maxAllowedFps, 60);
    assert.equal(tizen4k120.allow120Fps, false);
    assert.equal(
      tizen4k120.reason,
      "1440p and 4K max out at 60 FPS on TV WebRTC decoders; choose 1080p for 120 FPS."
    );
    assert.equal(tizen4k120.reason, TIZEN_HIGH_RES_FPS_HINT);

    const tizen1440p120 = guardTizenResolutionFps(2560, 1440, 120, {
      isTizen: true,
      maxHostFps: 1000,
    });
    assert.equal(tizen1440p120.fps, 60);
    assert.equal(tizen1440p120.capped, true);
    assert.equal(tizen1440p120.maxAllowedFps, 60);
    assert.equal(tizen1440p120.allow120Fps, false);
    assert.equal(tizen1440p120.reason, TIZEN_HIGH_RES_FPS_HINT);

    const tizen1440p90 = guardTizenResolutionFps(2560, 1440, 90, {
      isTizen: true,
      maxHostFps: 1000,
    });
    assert.equal(tizen1440p90.fps, 60);
    assert.equal(tizen1440p90.capped, true);
    assert.equal(tizen1440p90.allow120Fps, false);

    const tizen1080p120 = guardTizenResolutionFps(1920, 1080, 120, {
      isTizen: true,
      maxHostFps: 1000,
    });
    assert.equal(tizen1080p120.fps, 120);
    assert.equal(tizen1080p120.capped, false);
    assert.equal(tizen1080p120.allow120Fps, true);
    assert.equal(tizen1080p120.reason, "");

    const tizen720p120 = guardTizenResolutionFps(1280, 720, 120, {
      isTizen: true,
      maxHostFps: 1000,
    });
    assert.equal(tizen720p120.fps, 120);
    assert.equal(tizen720p120.capped, false);
    assert.equal(tizen720p120.allow120Fps, true);

    const desktop1440p120 = guardTizenResolutionFps(2560, 1440, 120, {
      isTizen: false,
      maxHostFps: 1000,
    });
    assert.equal(desktop1440p120.fps, 120);
    assert.equal(desktop1440p120.capped, false);
    assert.equal(desktop1440p120.allow120Fps, true);

    const hostCapped60 = guardTizenResolutionFps(1920, 1080, 120, {
      isTizen: true,
      maxHostFps: 60,
    });
    assert.equal(hostCapped60.fps, 60);
    assert.equal(hostCapped60.capped, true);
    assert.equal(hostCapped60.allow120Fps, false);
  });

  it("clamps discrete bitrate steps by capabilities.bitratesKbps, maps nearest slider index, and provides neutral helper copy", () => {
    const full = getBitrateStepsKbps(normalizeVibepolloCapabilities(LIVE_HOST_CAPS));
    assert.deepEqual(full, [10000, 15000, 20000, 25000, 30000, 40000, 50000, 60000, 80000, 100000, 120000]);
    assert.equal(full[findNearestBitrateIndex(full, 80000)], 80000);
    assert.equal(full[findNearestBitrateIndex(full, 100000)], 100000);
    assert.equal(full[findNearestBitrateIndex(full, 120000)], 120000);
    assert.ok(80000 > HIGH_BITRATE_NIC_THRESHOLD_KBPS);
    assert.equal(
      HIGH_BITRATE_NIC_HINT,
      "Bitrates above 60 Mbps require strong Wi-Fi or Gigabit networking; lower bitrate if you notice stutter."
    );

    const capped60 = getBitrateStepsKbps({
      bitratesKbps: [10000, 20000, 40000, 60000],
      maxBitrateKbps: 60000,
    });
    assert.deepEqual(capped60, [10000, 15000, 20000, 25000, 30000, 40000, 50000, 60000]);
  });
});
