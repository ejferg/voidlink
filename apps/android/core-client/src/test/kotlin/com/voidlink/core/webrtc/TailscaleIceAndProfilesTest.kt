package com.voidlink.core.webrtc

import com.voidlink.core.model.StreamProfileType
import com.voidlink.core.model.VideoPacingMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.webrtc.PeerConnection
import java.io.File

class TailscaleIceAndProfilesTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun enforcesNetworkIgnoreMaskZeroAndDirectUdpRtcConfiguration() {
        val factoryOptions = IceCandidateAnalyzer.createTailscaleAwareFactoryOptions()
        assertEquals(0, factoryOptions.networkIgnoreMask)

        val rtcConfig = IceCandidateAnalyzer.createRtcConfiguration(emptyList())
        assertEquals(PeerConnection.SdpSemantics.UNIFIED_PLAN, rtcConfig.sdpSemantics)
        assertEquals(PeerConnection.BundlePolicy.MAXBUNDLE, rtcConfig.bundlePolicy)
        assertEquals(PeerConnection.RtcpMuxPolicy.REQUIRE, rtcConfig.rtcpMuxPolicy)
        assertEquals(PeerConnection.IceTransportsType.ALL, rtcConfig.iceTransportsType)
        assertEquals(
            PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY,
            rtcConfig.continualGatheringPolicy,
        )
        assertFalse(rtcConfig.enableCpuOveruseDetection)
        assertFalse(rtcConfig.suspendBelowMinBitrate)
        assertTrue(rtcConfig.audioJitterBufferFastAccelerate)
    }

    @Test
    fun classifiesTailscaleDirectUdpLanDirectAndRelayedCandidatePairs() {
        val tsLocal = "candidate:1 1 udp 2122260223 100.90.1.2 51820 typ host generation 0"
        val tsRemote = "a=candidate:2 1 udp 2122260223 100.88.12.34 50123 typ host generation 0"
        val tsPair = IceCandidateAnalyzer.classifyPair(tsLocal, tsRemote)
        assertEquals(IcePathClassification.TAILSCALE_DIRECT_UDP, tsPair.classification)
        assertTrue(tsPair.isTailscaleDirect)
        assertFalse(tsPair.isRelay)
        assertEquals("100.90.1.2", tsPair.localIp)
        assertEquals("100.88.12.34", tsPair.remoteIp)
        assertTrue(tsPair.summaryLabel.contains("100.88.12.34"))

        val lanLocal = "candidate:3 1 udp 2122260223 10.0.0.15 49152 typ host"
        val lanRemote = "candidate:4 1 udp 2122260223 10.0.0.40 49153 typ host"
        val lanPair = IceCandidateAnalyzer.classifyPair(lanLocal, lanRemote)
        assertEquals(IcePathClassification.LAN_DIRECT_UDP, lanPair.classification)
        assertFalse(lanPair.isTailscaleDirect)
        assertFalse(lanPair.isRelay)

        val relayLocal = "candidate:5 1 udp 16777215 198.51.100.9 3478 typ relay raddr 100.90.1.2 rport 51820"
        val relayPair = IceCandidateAnalyzer.classifyPair(relayLocal, tsRemote)
        assertEquals(IcePathClassification.RELAYED, relayPair.classification)
        assertTrue(relayPair.isRelay)
        assertFalse(relayPair.isTailscaleDirect)
    }

    @Test
    fun resolvesLocalGigEAndRemoteTailscaleWanProfilesWithBoundsAndPersistence() {
        // 1. Local Gigabit LAN defaults (80-150 Mbps, latency pacing, 1500 MTU)
        val lanResolved = StreamProfileResolver.resolve(
            hostAddress = "10.0.0.40",
            prefs = HostStreamPreferences(hostId = "lan-pc", autoSelectProfile = true),
            hostMaxBitrateKbps = 150_000,
        )
        assertEquals(StreamProfileType.LOCAL_GIGE, lanResolved.profileType)
        assertEquals(100_000, lanResolved.streamConfig.bitrateKbps)
        assertEquals(VideoPacingMode.LATENCY, lanResolved.streamConfig.pacingMode)
        assertEquals(1500, lanResolved.streamConfig.mtuBytes)
        assertEquals(1400, lanResolved.rtpPayloadCeilingBytes)

        // 2. Remote Tailscale WAN defaults (25-55 Mbps, balanced pacing, 1280 WireGuard MTU)
        val wanResolved = StreamProfileResolver.resolve(
            hostAddress = "100.88.12.34",
            prefs = HostStreamPreferences(
                hostId = "remote-pc",
                autoSelectProfile = true,
                customBitrateKbps = 120_000, // clamped down to WAN 55 Mbps ceiling
                balancedQueueLimitMs = 35,
            ),
            hostMaxBitrateKbps = 150_000,
        )
        assertEquals(StreamProfileType.REMOTE_TAILSCALE_WAN, wanResolved.profileType)
        assertEquals(55_000, wanResolved.streamConfig.bitrateKbps)
        assertEquals(VideoPacingMode.BALANCED, wanResolved.streamConfig.pacingMode)
        assertEquals(1280, wanResolved.streamConfig.mtuBytes)
        assertEquals(1180, wanResolved.rtpPayloadCeilingBytes)
        assertEquals(35, wanResolved.videoMaxFrameAgeMs)

        // 3. MagicDNS *.ts.net also resolves to REMOTE_TAILSCALE_WAN
        val magicResolved = StreamProfileResolver.resolve(
            hostAddress = "gaming-pc.tail9a1b.ts.net",
            prefs = HostStreamPreferences(hostId = "magic-pc", autoSelectProfile = true),
        )
        assertEquals(StreamProfileType.REMOTE_TAILSCALE_WAN, magicResolved.profileType)
        assertEquals(35_000, magicResolved.streamConfig.bitrateKbps)

        // 4. Per-host JSON preferences persistence round-trip
        val prefsFile = File(tempFolder.root, "stream-prefs.json")
        val writer = JsonFileHostStreamPreferencesStore(prefsFile)
        val saved = HostStreamPreferences(
            hostId = "remote-pc",
            profileType = StreamProfileType.REMOTE_TAILSCALE_WAN,
            autoSelectProfile = false,
            customBitrateKbps = 45_000,
            customMtuBytes = 1280,
        )
        writer.save(saved)

        val reader = JsonFileHostStreamPreferencesStore(prefsFile)
        val loaded = reader.get("remote-pc")
        assertNotNull(loaded)
        assertEquals(saved, loaded)
    }

    @Test
    fun instantIdrControllerSendsLatencyResyncAndEnforcesCooldown() {
        var nowMs = 1_000L
        val sentPayloads = ArrayList<String>()
        val controller = InstantIdrController(minIntervalMs = 500L, clockMs = { nowMs })

        // Closed channel returns ChannelNotOpen and does not start cooldown.
        assertEquals(InstantIdrResult.ChannelNotOpen, controller.trigger { false })

        // First open trigger emits exact Vibepollo latency_resync JSON payload.
        assertEquals(
            InstantIdrResult.Sent,
            controller.trigger { payload ->
                sentPayloads.add(payload)
                true
            },
        )
        assertEquals(listOf("""{"type":"latency_resync"}"""), sentPayloads)

        // Rapid retry within 500ms is throttled.
        nowMs = 1_200L
        val throttled = controller.trigger { true }
        assertTrue(throttled is InstantIdrResult.Throttled)
        assertEquals(300L, (throttled as InstantIdrResult.Throttled).retryAfterMs)

        // After cooldown elapses, next click succeeds.
        nowMs = 1_600L
        assertEquals(InstantIdrResult.Sent, controller.trigger { sentPayloads.add(it); true })
        assertEquals(2, sentPayloads.size)
    }
}
