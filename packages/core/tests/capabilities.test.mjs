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
  isTizenWebViewEnvironment,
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

const TIZEN_65_UA =
  "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36";

describe("@voidlink/core Vibepollo capability normalization, codec intersection & guards", () => {
  it("normalizes live Vibepollo capabilities for non-Tizen browsers (defaulting to HEVC when supported)", () => {
    const norm = normalizeVibepolloCapabilities(LIVE_HOST_CAPS, { isTizenWebView: false });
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

    // Non-Tizen defaults to HEVC when supported by host
    for (const mode of norm.videoModes) {
      assert.equal(mode.defaultCodec, "hevc");
      assert.ok(mode.frameRates.includes(120));
    }
  });

  it("detects Tizen WebView via userAgent or window.tizen and defaults defaultCodec to h264 with <= 60 FPS for 1440p/4K", () => {
    assert.equal(isTizenWebViewEnvironment(null, { userAgent: TIZEN_65_UA }), true);
    assert.equal(isTizenWebViewEnvironment({ tizen: {} }, { userAgent: "Chrome/120" }), true);
    assert.equal(isTizenWebViewEnvironment({}, { userAgent: "Mozilla/5.0 Chrome/120" }), false);

    // Verify normalizeVibepolloCapabilities auto-detects Tizen UA and sets defaultCodec = h264
    const prevNavigator = globalThis.navigator;
    try {
      Object.defineProperty(globalThis, "navigator", {
        value: { userAgent: TIZEN_65_UA },
        configurable: true,
      });
      const tizenNorm = normalizeVibepolloCapabilities(LIVE_HOST_CAPS);
      for (const mode of tizenNorm.videoModes) {
        assert.equal(mode.defaultCodec, "h264", `Expected h264 default for ${mode.width}x${mode.height}`);
        assert.ok(mode.codecs.includes("h264"));
        if (mode.width >= 2560 || mode.height >= 1440) {
          assert.deepEqual(
            mode.frameRates,
            [30, 60],
            `Expected ${mode.width}x${mode.height} frameRates clamped to <= 60 on Tizen`
          );
        } else {
          assert.ok(
            mode.frameRates.includes(120),
            `Expected ${mode.width}x${mode.height} to retain 120 FPS on Tizen`
          );
        }
      }
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        value: prevNavigator,
        configurable: true,
      });
    }
  });

  it("intersects host x client codecs, falls back av1 -> hevc -> h264, and guards HEVC black screen on Tizen WebView", () => {
    const hostCaps = normalizeVibepolloCapabilities(LIVE_HOST_CAPS, { isTizenWebView: false });

    // 1. Non-Tizen: AV1 requested on RTX 30-series host (av1.supported === false) -> auto-selects hevc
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

    // 2. Tizen WebView: HEVC is disabled to avoid black screen and auto-heals stuck profiles to h264
    const tizenHevcHeal = resolveEffectiveStreamCodec(
      "hevc",
      false,
      hostCaps,
      { h264: true, hevc: { supported: true, hdr: true }, av1: false },
      { isTizenWebView: true }
    );
    assert.equal(tizenHevcHeal.codec, "h264");
    assert.equal(tizenHevcHeal.fellBack, true);
    assert.equal(tizenHevcHeal.intersection.byCodec.hevc.supported, false);
    assert.equal(tizenHevcHeal.intersection.byCodec.hevc.caption, TIZEN_HEVC_UNSUPPORTED_CAPTION);
    assert.equal(tizenHevcHeal.intersection.byCodec.hevc.caption, "Unsupported by Tizen WebRTC decoder");

    // 3. Non-Tizen where client lacks HEVC still reports "Not supported by TV"
    const noLocalHevc = intersectVideoCodecs(
      hostCaps,
      { h264: true, hevc: false, av1: false },
      { isTizenWebView: false }
    );
    assert.equal(noLocalHevc.byCodec.hevc.caption, "Not supported by TV");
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

  it("clamps both 1440p (2560x1440) and 4K (3840x2160) to <= 60 FPS on Tizen while retaining 120 FPS for 720p/1080p", () => {
    const expectedHint =
      "1440p and 4K max out at 60 FPS on TV WebRTC decoders; choose 1080p for 120 FPS.";
    assert.equal(TIZEN_HIGH_RES_FPS_HINT, expectedHint);

    for (const [w, h] of [
      [2560, 1440],
      [3840, 2160],
    ]) {
      const guard120 = guardTizenResolutionFps(w, h, 120, { isTizen: true, maxHostFps: 1000 });
      assert.equal(guard120.fps, 60);
      assert.equal(guard120.capped, true);
      assert.equal(guard120.maxAllowedFps, 60);
      assert.equal(guard120.allow120Fps, false);
      assert.equal(guard120.reason, expectedHint);

      const guard90 = guardTizenResolutionFps(w, h, 90, { isTizen: true, maxHostFps: 1000 });
      assert.equal(guard90.fps, 60);
      assert.equal(guard90.capped, true);
    }

    for (const [w, h] of [
      [1280, 720],
      [1920, 1080],
    ]) {
      const guard120 = guardTizenResolutionFps(w, h, 120, { isTizen: true, maxHostFps: 1000 });
      assert.equal(guard120.fps, 120);
      assert.equal(guard120.capped, false);
      assert.equal(guard120.allow120Fps, true);
      assert.equal(guard120.reason, "");
    }

    const hostCapped60 = guardTizenResolutionFps(1920, 1080, 120, {
      isTizen: true,
      maxHostFps: 60,
    });
    assert.equal(hostCapped60.fps, 60);
    assert.equal(hostCapped60.capped, true);
    assert.equal(hostCapped60.allow120Fps, false);
  });

  it("clamps discrete bitrate steps by capabilities.bitratesKbps and exposes neutral > 60 Mbps helper copy", () => {
    assert.equal(
      HIGH_BITRATE_NIC_HINT,
      "Bitrates above 60 Mbps require strong Wi-Fi or Gigabit Ethernet; lower bitrate if you notice stutter."
    );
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
