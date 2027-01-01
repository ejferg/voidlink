package com.voidlink.core.webrtc

import com.voidlink.core.network.NetworkBoundaryPolicy
import org.webrtc.RTCStats
import org.webrtc.RTCStatsReport
import java.util.Locale

/**
 * Immutable 1 Hz hardware + WebRTC + Tailscale WAN telemetry snapshot consumed by `:ui-tv`.
 */
data class StreamTelemetrySnapshot(
    val width: Int = 0,
    val height: Int = 0,
    val hdr10Active: Boolean = false,
    val codecLabel: String = "--",
    val decodedFps: Double? = null,
    val bitrateMbps: Double? = null,
    val mediaCodecDecodeMs: Double? = null,
    val rttMs: Double? = null,
    val jitterMs: Double? = null,
    val packetsReceived: Long? = null,
    val packetsLost: Long? = null,
    val packetLossPct: Double? = null,
    val framesDecoded: Long? = null,
    val framesDropped: Long? = null,
    val activeIcePair: ActiveIcePairInfo = ActiveIcePairInfo(),
) {
    val resolutionLabel: String
        get() = if (width > 0 && height > 0) "${width}×${height}" else "--"

    val hdrLabel: String
        get() = if (hdr10Active) "HDR10" else "SDR"

    val fpsLabel: String
        get() = decodedFps?.let { String.format(Locale.US, "%.1f fps", it) } ?: "-- fps"

    val bitrateLabel: String
        get() = bitrateMbps?.let { String.format(Locale.US, "%.1f Mbps", it) } ?: "-- Mbps"

    val decodeMsLabel: String
        get() = mediaCodecDecodeMs?.let { String.format(Locale.US, "%.1f ms", it) } ?: "-- ms"

    val rttJitterLabel: String
        get() {
            val rtt = rttMs?.let { String.format(Locale.US, "%.1f", it) } ?: "--"
            val jit = jitterMs?.let { String.format(Locale.US, "%.1f", it) } ?: "--"
            return "$rtt / $jit ms"
        }

    val lossLabel: String
        get() = packetLossPct?.let { String.format(Locale.US, "%.2f%%", it) } ?: "0.00%"

    val icePairLabel: String
        get() = activeIcePair.summaryLabel.ifBlank {
            when {
                activeIcePair.isRelay -> "Relay (DERP/TURN)"
                activeIcePair.isTailscaleDirect -> "Tailscale Direct P2P"
                else -> "Connecting…"
            }
        }
}

/**
 * Pure 1 Hz `RTCStatsReport` + [HardwareDecoderTelemetry] aggregator.
 *
 * Computes delta bitrate (Mbps), decoded FPS, RTT (ms), jitter (ms), packet loss (%),
 * hardware `MediaCodec` decode time (ms), and active ICE pair (`100.x.y.z` direct vs. relay)
 * with zero decode-thread allocations.
 */
class StreamTelemetryAggregator {

    private data class PreviousSample(
        val timestampMs: Long,
        val videoStatsId: String?,
        val bytesReceived: Long?,
        val rtcFramesDecoded: Long?,
        val decoderFramesDecoded: Long,
        val totalDecodeTimeSec: Double?,
    )

    private var previous: PreviousSample? = null

    fun reset() {
        previous = null
    }

    fun ingest(
        report: RTCStatsReport,
        decoder: HardwareDecoderTelemetry,
        fallbackIcePair: ActiveIcePairInfo = ActiveIcePairInfo(),
        nowMs: Long = System.currentTimeMillis(),
    ): StreamTelemetrySnapshot {
        val statsMap = report.statsMap
        val videoInbound = pickPrimaryVideoInbound(statsMap)
        val selectedPair = pickSelectedCandidatePair(statsMap)

        val prev = previous
        val deltaSec = if (prev != null) ((nowMs - prev.timestampMs).coerceAtLeast(50L)) / 1000.0 else 0.0
        val sameStream = prev != null && videoInbound != null && videoInbound.id == prev.videoStatsId

        val bytesReceived = videoInbound?.memberLong("bytesReceived")
        val rtcFramesDecoded = videoInbound?.memberLong("framesDecoded")
        val rtcFramesDropped = videoInbound?.memberLong("framesDropped")
        val packetsReceived = videoInbound?.memberLong("packetsReceived")
        val packetsLost = videoInbound?.memberLong("packetsLost")
        val totalDecodeTimeSec = videoInbound?.memberDouble("totalDecodeTime")
        val jitterSec = videoInbound?.memberDouble("jitter")

        val bitrateMbps: Double? = if (
            sameStream &&
            bytesReceived != null &&
            prev?.bytesReceived != null &&
            bytesReceived >= prev.bytesReceived &&
            deltaSec > 0.0
        ) {
            ((bytesReceived - prev.bytesReceived) * 8.0) / (deltaSec * 1_000_000.0)
        } else {
            null
        }

        val decodedFps: Double? = when {
            prev != null &&
                decoder.framesDecoded > prev.decoderFramesDecoded &&
                deltaSec > 0.0 -> (decoder.framesDecoded - prev.decoderFramesDecoded) / deltaSec

            sameStream &&
                rtcFramesDecoded != null &&
                prev?.rtcFramesDecoded != null &&
                rtcFramesDecoded >= prev.rtcFramesDecoded &&
                deltaSec > 0.0 -> (rtcFramesDecoded - prev.rtcFramesDecoded) / deltaSec

            else -> videoInbound?.memberDouble("framesPerSecond")
        }

        val rtcDecodeMs: Double? = if (
            sameStream &&
            totalDecodeTimeSec != null &&
            prev?.totalDecodeTimeSec != null &&
            rtcFramesDecoded != null &&
            prev.rtcFramesDecoded != null &&
            rtcFramesDecoded > prev.rtcFramesDecoded &&
            totalDecodeTimeSec >= prev.totalDecodeTimeSec
        ) {
            ((totalDecodeTimeSec - prev.totalDecodeTimeSec) / (rtcFramesDecoded - prev.rtcFramesDecoded)) * 1000.0
        } else {
            null
        }

        // Prefer exact hardware MediaCodec zero-copy timing when frames have been decoded.
        val mediaCodecDecodeMs: Double? = when {
            decoder.framesDecoded > 0L && decoder.avgDecodeTimeMs > 0.0 -> decoder.avgDecodeTimeMs
            decoder.framesDecoded > 0L && decoder.lastDecodeTimeMs > 0.0 -> decoder.lastDecodeTimeMs
            else -> rtcDecodeMs
        }

        val rttMs: Double? = selectedPair?.memberDouble("currentRoundTripTime")?.times(1000.0)
        val jitterMs: Double? = jitterSec?.times(1000.0)

        val packetLossPct: Double? = if (packetsReceived != null && packetsLost != null) {
            val total = packetsReceived + packetsLost
            if (total > 0L) (packetsLost.toDouble() / total.toDouble()) * 100.0 else 0.0
        } else {
            null
        }

        val width = decoder.outputWidth.takeIf { it > 0 }
            ?: videoInbound?.memberLong("frameWidth")?.toInt()
            ?: 0
        val height = decoder.outputHeight.takeIf { it > 0 }
            ?: videoInbound?.memberLong("frameHeight")?.toInt()
            ?: 0

        val codecMime = videoInbound?.memberString("codecId")
            ?.let { statsMap[it]?.memberString("mimeType") }
            ?.ifBlank { null }
            ?: decoder.mimeType
        val codecLabel = normalizeCodecLabel(codecMime)

        val resolvedIcePair = resolveIcePairFromStats(statsMap, selectedPair) ?: fallbackIcePair

        previous = PreviousSample(
            timestampMs = nowMs,
            videoStatsId = videoInbound?.id,
            bytesReceived = bytesReceived,
            rtcFramesDecoded = rtcFramesDecoded,
            decoderFramesDecoded = decoder.framesDecoded,
            totalDecodeTimeSec = totalDecodeTimeSec,
        )

        return StreamTelemetrySnapshot(
            width = width,
            height = height,
            hdr10Active = decoder.hdr10Active,
            codecLabel = codecLabel,
            decodedFps = decodedFps,
            bitrateMbps = bitrateMbps,
            mediaCodecDecodeMs = mediaCodecDecodeMs,
            rttMs = rttMs,
            jitterMs = jitterMs,
            packetsReceived = packetsReceived,
            packetsLost = packetsLost,
            packetLossPct = packetLossPct,
            framesDecoded = if (decoder.framesDecoded > 0L) decoder.framesDecoded else rtcFramesDecoded,
            framesDropped = if (decoder.framesDropped > 0L) decoder.framesDropped else rtcFramesDropped,
            activeIcePair = resolvedIcePair,
        )
    }

    private fun pickPrimaryVideoInbound(statsMap: Map<String, RTCStats>): RTCStats? {
        var best: RTCStats? = null
        var bestBytes = -1L
        for (entry in statsMap.values) {
            if (entry.type != "inbound-rtp") continue
            val kind = entry.memberString("kind").ifBlank { entry.memberString("mediaType") }
            if (!kind.equals("video", ignoreCase = true)) continue
            val bytes = entry.memberLong("bytesReceived") ?: 0L
            if (best == null || bytes > bestBytes) {
                best = entry
                bestBytes = bytes
            }
        }
        return best
    }

    private fun pickSelectedCandidatePair(statsMap: Map<String, RTCStats>): RTCStats? {
        var fallback: RTCStats? = null
        for (entry in statsMap.values) {
            if (entry.type != "candidate-pair") continue
            if (entry.memberString("state") != "succeeded") continue
            val selected = entry.memberBoolean("selected")
            val nominated = entry.memberBoolean("nominated")
            if (selected) return entry
            if (nominated || fallback == null) fallback = entry
        }
        return fallback
    }

    private fun resolveIcePairFromStats(
        statsMap: Map<String, RTCStats>,
        pair: RTCStats?,
    ): ActiveIcePairInfo? {
        if (pair == null) return null
        val local = pair.memberString("localCandidateId").takeIf { it.isNotEmpty() }?.let { statsMap[it] }
        val remote = pair.memberString("remoteCandidateId").takeIf { it.isNotEmpty() }?.let { statsMap[it] }
        if (local == null && remote == null) return null

        val localIp = local?.memberString("address").orEmpty().ifBlank { local?.memberString("ip").orEmpty() }
        val remoteIp = remote?.memberString("address").orEmpty().ifBlank { remote?.memberString("ip").orEmpty() }
        val localType = local?.memberString("candidateType").orEmpty()
        val remoteType = remote?.memberString("candidateType").orEmpty()

        val isRelay = localType.equals("relay", ignoreCase = true) ||
            remoteType.equals("relay", ignoreCase = true)
        val isTailscaleDirect = !isRelay && (
            NetworkBoundaryPolicy.isTailscaleCgnatIpv4(localIp) ||
                NetworkBoundaryPolicy.isTailscaleCgnatIpv4(remoteIp)
            )
        val isLanDirect = !isRelay && !isTailscaleDirect && (
            NetworkBoundaryPolicy.isRfc1918PrivateIpv4(localIp) ||
                NetworkBoundaryPolicy.isRfc1918PrivateIpv4(remoteIp)
            )

        val classification = when {
            isRelay -> IcePathClassification.RELAYED
            isTailscaleDirect -> IcePathClassification.TAILSCALE_DIRECT_UDP
            isLanDirect -> IcePathClassification.LAN_DIRECT_UDP
            else -> IcePathClassification.OTHER
        }

        val summary = "${localIp.ifBlank { "?" }} ↔ ${remoteIp.ifBlank { "?" }} (${classification.label})"
        return ActiveIcePairInfo(
            localIp = localIp,
            remoteIp = remoteIp,
            classification = classification,
            isTailscaleDirect = isTailscaleDirect,
            isRelay = isRelay,
            summaryLabel = summary,
        )
    }

    private fun normalizeCodecLabel(mime: String): String {
        val lower = mime.lowercase()
        return when {
            lower.contains("h265") || lower.contains("hevc") -> "HEVC"
            lower.contains("av1") || lower.contains("av01") -> "AV1"
            lower.contains("h264") || lower.contains("avc") -> "H.264"
            else -> "--"
        }
    }

    private fun RTCStats.memberDouble(key: String): Double? {
        val v = members[key] ?: return null
        val d = when (v) {
            is Number -> v.toDouble()
            is String -> v.toDoubleOrNull()
            else -> null
        }
        return if (d != null && d.isFinite()) d else null
    }

    private fun RTCStats.memberLong(key: String): Long? {
        val v = members[key] ?: return null
        return when (v) {
            is Number -> v.toLong()
            is String -> v.toLongOrNull()
            else -> null
        }
    }

    private fun RTCStats.memberString(key: String): String =
        (members[key] as? String)?.trim().orEmpty()

    private fun RTCStats.memberBoolean(key: String): Boolean =
        (members[key] as? Boolean) == true
}
