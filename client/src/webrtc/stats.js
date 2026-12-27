/**
 * Lightweight 1 Hz RTCPeerConnection.getStats() telemetry collector.
 * Computes live bitrate (Mbps), decoded FPS, RTT, jitter, hardware decode time
 * (ms/frame), frames decoded/dropped, packet loss, and negotiated codec with
 * minimal allocations and zero DOM layout thrashing.
 */

function finiteNum(value) {
  return typeof value === "number" && isFinite(value) ? value : null;
}

function pickPrimaryInbound(list) {
  if (!list || list.length === 0) {
    return null;
  }
  let best = list[0];
  for (let i = 1; i < list.length; i += 1) {
    const candidate = list[i];
    const bestDecoded = Number(best.framesDecoded) || 0;
    const candDecoded = Number(candidate.framesDecoded) || 0;
    if (
      candDecoded > bestDecoded ||
      (candDecoded === bestDecoded &&
        (Number(candidate.bytesReceived) || 0) > (Number(best.bytesReceived) || 0))
    ) {
      best = candidate;
    }
  }
  return best;
}

export function createStatsMonitor(peerConnection, options) {
  const opts = options || {};
  const intervalMs = typeof opts.intervalMs === "number" && opts.intervalMs >= 250 ? opts.intervalMs : 1000;
  const onStats = typeof opts.onStats === "function" ? opts.onStats : function () {};

  let timer = null;
  let stopped = false;
  let prev = null;

  async function sample() {
    if (stopped || !peerConnection || peerConnection.connectionState === "closed") {
      return;
    }
    try {
      const report = await peerConnection.getStats();
      if (stopped) {
        return;
      }

      const videoInbounds = [];
      const audioInbounds = [];
      let selectedPair = null;

      report.forEach(function (entry) {
        if (!entry) return;
        const kind = entry.kind || entry.mediaType;
        if (entry.type === "inbound-rtp" && entry.isRemote !== true) {
          if (kind === "video") videoInbounds.push(entry);
          else if (kind === "audio") audioInbounds.push(entry);
        } else if (
          entry.type === "candidate-pair" &&
          entry.state === "succeeded" &&
          (entry.selected === true || entry.nominated === true || !selectedPair)
        ) {
          selectedPair = entry;
        }
      });

      const video = pickPrimaryInbound(videoInbounds);
      const audio = pickPrimaryInbound(audioInbounds);
      const now = performance.now();
      const deltaSec = prev ? Math.max(0.05, (now - prev.now) / 1000) : 0;
      const sameVideo = Boolean(prev && video && video.id && video.id === prev.videoId);

      const bytes = video ? finiteNum(video.bytesReceived) : null;
      const framesDecoded = video ? finiteNum(video.framesDecoded) : null;
      const framesDropped = video ? finiteNum(video.framesDropped) : null;
      const packetsReceived = video ? finiteNum(video.packetsReceived) : null;
      const packetsLost = video ? finiteNum(video.packetsLost) : null;
      const totalDecodeTime = video ? finiteNum(video.totalDecodeTime) : null;
      const jitterBufferDelay = video ? finiteNum(video.jitterBufferDelay) : null;
      const jitterBufferEmitted = video ? finiteNum(video.jitterBufferEmittedCount) : null;
      const jitterSec = video ? finiteNum(video.jitter) : null;

      let bitrateMbps = null;
      if (sameVideo && bytes !== null && prev.bytes !== null && bytes >= prev.bytes && deltaSec > 0) {
        bitrateMbps = ((bytes - prev.bytes) * 8) / (deltaSec * 1000000);
      }

      let decodedFps = video ? finiteNum(video.framesPerSecond) : null;
      if (
        sameVideo &&
        framesDecoded !== null &&
        prev.framesDecoded !== null &&
        framesDecoded >= prev.framesDecoded &&
        deltaSec > 0
      ) {
        decodedFps = (framesDecoded - prev.framesDecoded) / deltaSec;
      }

      let decodeTimeMs = null;
      if (
        sameVideo &&
        totalDecodeTime !== null &&
        prev.totalDecodeTime !== null &&
        framesDecoded !== null &&
        prev.framesDecoded !== null
      ) {
        const dTime = totalDecodeTime - prev.totalDecodeTime;
        const dFrames = framesDecoded - prev.framesDecoded;
        if (dTime >= 0 && dFrames > 0) {
          decodeTimeMs = (dTime / dFrames) * 1000;
        }
      }

      let jitterBufferMs = null;
      if (
        sameVideo &&
        jitterBufferDelay !== null &&
        prev.jitterBufferDelay !== null &&
        jitterBufferEmitted !== null &&
        prev.jitterBufferEmitted !== null
      ) {
        const dDelay = jitterBufferDelay - prev.jitterBufferDelay;
        const dEmit = jitterBufferEmitted - prev.jitterBufferEmitted;
        if (dDelay >= 0 && dEmit > 0) {
          jitterBufferMs = (dDelay / dEmit) * 1000;
        }
      }

      let rttMs = null;
      if (selectedPair) {
        const rttSec = finiteNum(selectedPair.currentRoundTripTime);
        if (rttSec !== null) {
          rttMs = rttSec * 1000;
        }
      }

      let codecMime = null;
      if (video && typeof video.codecId === "string") {
        const codecEntry = report.get(video.codecId);
        if (codecEntry && typeof codecEntry.mimeType === "string") {
          codecMime = codecEntry.mimeType;
        }
      }

      let packetLossPct = null;
      if (packetsReceived !== null && packetsLost !== null && packetsReceived + packetsLost > 0) {
        packetLossPct = (packetsLost / (packetsReceived + packetsLost)) * 100;
      }

      const snapshot = {
        bitrateMbps: bitrateMbps,
        decodedFps: decodedFps,
        rttMs: rttMs,
        jitterMs: jitterSec !== null ? jitterSec * 1000 : null,
        jitterBufferMs: jitterBufferMs,
        decodeTimeMs: decodeTimeMs,
        framesDecoded: framesDecoded,
        framesDropped: framesDropped,
        packetsReceived: packetsReceived,
        packetsLost: packetsLost,
        packetLossPct: packetLossPct,
        codec: codecMime,
        audioJitterMs: audio && finiteNum(audio.jitter) !== null ? audio.jitter * 1000 : null,
        frameWidth: video ? finiteNum(video.frameWidth) : null,
        frameHeight: video ? finiteNum(video.frameHeight) : null,
      };

      prev = {
        now: now,
        videoId: video ? video.id : null,
        bytes: bytes,
        framesDecoded: framesDecoded,
        totalDecodeTime: totalDecodeTime,
        jitterBufferDelay: jitterBufferDelay,
        jitterBufferEmitted: jitterBufferEmitted,
      };

      onStats(snapshot);
    } catch (_err) {
      // Telemetry must never interrupt streaming.
    }

    if (!stopped) {
      timer = window.setTimeout(sample, intervalMs);
    }
  }

  return {
    start: function () {
      if (timer !== null || stopped) return;
      sample();
    },
    stop: function () {
      stopped = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      prev = null;
    },
  };
}
