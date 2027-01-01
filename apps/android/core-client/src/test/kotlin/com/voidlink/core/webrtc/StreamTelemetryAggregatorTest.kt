package com.voidlink.core.webrtc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.webrtc.RTCStats
import org.webrtc.RTCStatsReport

class StreamTelemetryAggregatorTest {

    private fun buildReport(
        timestampUs: Long,
        bytesReceived: Long,
        packetsReceived: Long,
        packetsLost: Long,
        jitterSec: Double,
        rttSec: Double,
        localIp: String,
        remoteIp: String,
        localType: String = "host",
        remoteType: String = "host",
    ): RTCStatsReport {
        val map = linkedMapOf<String, RTCStats>(
            "codec-hevc" to RTCStats(
                timestampUs,
                "codec",
                "codec-hevc",
                mapOf("mimeType" to "video/H265"),
            ),
            "inbound-video" to RTCStats(
                timestampUs,
                "inbound-rtp",
                "inbound-video",
                mapOf(
                    "kind" to "video",
                    "codecId" to "codec-hevc",
                    "bytesReceived" to bytesReceived,
                    "framesDecoded" to 120L,
                    "framesDropped" to 0L,
                    "packetsReceived" to packetsReceived,
                    "packetsLost" to packetsLost,
                    "jitter" to jitterSec,
                    "frameWidth" to 3840L,
                    "frameHeight" to 2160L,
                ),
            ),
            "local-cand" to RTCStats(
                timestampUs,
                "local-candidate",
                "local-cand",
                mapOf("address" to localIp, "candidateType" to localType),
            ),
            "remote-cand" to RTCStats(
                timestampUs,
                "remote-candidate",
                "remote-cand",
                mapOf("address" to remoteIp, "candidateType" to remoteType),
            ),
            "pair-1" to RTCStats(
                timestampUs,
                "candidate-pair",
                "pair-1",
                mapOf(
                    "state" to "succeeded",
                    "selected" to true,
                    "nominated" to true,
                    "localCandidateId" to "local-cand",
                    "remoteCandidateId" to "remote-cand",
                    "currentRoundTripTime" to rttSec,
                ),
            ),
        )
        return RTCStatsReport(timestampUs, map)
    }

    @Test
    fun aggregatesBitrateFpsMediaCodecDecodeRttJitterLossAndTailscaleDirectPair() {
        val aggregator = StreamTelemetryAggregator()

        val decoder1 = HardwareDecoderTelemetry(
            codecName = "OMX.Nvidia.h265.decode",
            mimeType = "video/hevc",
            hdr10Active = true,
            lowLatencyEnabled = true,
            outputWidth = 3840,
            outputHeight = 2160,
            framesDecoded = 60L,
            avgDecodeTimeMs = 1.8,
        )
        val report1 = buildReport(
            timestampUs = 1_000_000L,
            bytesReceived = 10_000_000L,
            packetsReceived = 10_000L,
            packetsLost = 10L,
            jitterSec = 0.0025,
            rttSec = 0.014,
            localIp = "100.90.1.2",
            remoteIp = "100.88.12.34",
        )
        aggregator.ingest(report1, decoder1, nowMs = 1_000L)

        // Second sample 1.0s later: +5,000,000 bytes (= 40.0 Mbps) & +60 frames (= 60.0 fps)
        val decoder2 = decoder1.copy(framesDecoded = 120L, avgDecodeTimeMs = 2.1)
        val report2 = buildReport(
            timestampUs = 2_000_000L,
            bytesReceived = 15_000_000L,
            packetsReceived = 19_980L,
            packetsLost = 20L,
            jitterSec = 0.003,
            rttSec = 0.0125,
            localIp = "100.90.1.2",
            remoteIp = "100.88.12.34",
        )
        val snap = aggregator.ingest(report2, decoder2, nowMs = 2_000L)

        assertEquals("3840×2160", snap.resolutionLabel)
        assertEquals("HEVC", snap.codecLabel)
        assertTrue(snap.hdr10Active)
        assertEquals("HDR10", snap.hdrLabel)
        assertEquals(60.0, snap.decodedFps!!, 0.1)
        assertEquals(40.0, snap.bitrateMbps!!, 0.1)
        assertEquals(2.1, snap.mediaCodecDecodeMs!!, 0.01)
        assertEquals(12.5, snap.rttMs!!, 0.01)
        assertEquals(3.0, snap.jitterMs!!, 0.01)
        assertEquals(0.10, snap.packetLossPct!!, 0.005)
        assertTrue(snap.activeIcePair.isTailscaleDirect)
        assertFalse(snap.activeIcePair.isRelay)
        assertTrue(snap.icePairLabel.contains("100.88.12.34"))
        assertTrue(snap.icePairLabel.contains("Tailscale Direct"))
    }

    @Test
    fun detectsRelayedIcePairAndHandlesEmptyReportWithoutCrashing() {
        val aggregator = StreamTelemetryAggregator()

        val relayReport = buildReport(
            timestampUs = 1_000_000L,
            bytesReceived = 1_000_000L,
            packetsReceived = 100L,
            packetsLost = 0L,
            jitterSec = 0.008,
            rttSec = 0.045,
            localIp = "198.51.100.9",
            remoteIp = "100.88.12.34",
            localType = "relay",
        )
        val relaySnap = aggregator.ingest(relayReport, HardwareDecoderTelemetry(), nowMs = 1_000L)
        assertTrue(relaySnap.activeIcePair.isRelay)
        assertFalse(relaySnap.activeIcePair.isTailscaleDirect)
        assertTrue(relaySnap.icePairLabel.contains("Relay"))

        aggregator.reset()
        val emptySnap = aggregator.ingest(RTCStatsReport(0L, emptyMap()), HardwareDecoderTelemetry(), nowMs = 2_000L)
        assertNotNull(emptySnap)
        assertEquals("--", emptySnap.resolutionLabel)
        assertEquals("SDR", emptySnap.hdrLabel)
    }
}
