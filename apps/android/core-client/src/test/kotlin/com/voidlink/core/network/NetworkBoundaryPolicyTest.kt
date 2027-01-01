package com.voidlink.core.network

import com.voidlink.core.model.StreamProfilePreset
import com.voidlink.core.model.StreamProfileType
import com.voidlink.core.model.VideoPacingMode
import com.voidlink.core.webrtc.WebRtcDefaults
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NetworkBoundaryPolicyTest {

    @Test
    fun acceptsRfc1918LoopbackTailscaleAndMagicDnsHosts() {
        assertTrue(NetworkBoundaryPolicy.isRfc1918PrivateIpv4("10.0.0.40"))
        assertTrue(NetworkBoundaryPolicy.isRfc1918PrivateIpv4("172.16.5.2"))
        assertTrue(NetworkBoundaryPolicy.isRfc1918PrivateIpv4("192.168.1.15"))
        assertTrue(NetworkBoundaryPolicy.isLoopbackIpv4("127.0.0.1"))
        assertTrue(NetworkBoundaryPolicy.isTailscaleCgnatIpv4("100.64.0.1"))
        assertTrue(NetworkBoundaryPolicy.isTailscaleCgnatIpv4("100.127.255.254"))
        assertTrue(NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost("gaming-pc.tail1234.ts.net"))
        assertTrue(NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost("gaming-pc"))
    }

    @Test
    fun rejectsPublicAndLinkLocalAddresses() {
        assertFalse(NetworkBoundaryPolicy.isTailscaleCgnatIpv4("100.63.255.255"))
        assertFalse(NetworkBoundaryPolicy.isTailscaleCgnatIpv4("100.128.0.1"))
        assertFalse(NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost("169.254.1.10"))
        assertFalse(NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost("8.8.8.8"))
        assertFalse(NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost("example.com"))
        assertFalse(NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost("010.0.0.1"))
    }

    @Test
    fun restrictsCleartextHttpStrictlyToBridgePingAndPairRoutesOn47991() {
        assertTrue(
            NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(
                "http://10.0.0.40:47991/vibepollo-bridge/ping"
            )
        )
        assertTrue(
            NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(
                "http://100.88.12.34:47991/vibepollo-bridge/pair/start"
            )
        )
        assertTrue(
            NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(
                "http://gaming-pc.tail1234.ts.net:47991/vibepollo-bridge/pair/poll"
            )
        )

        // Reject cleartext on :47990, non-bridge proxy paths on :47991, and public IPs.
        assertFalse(
            NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(
                "http://10.0.0.40:47990/api/apps"
            )
        )
        assertFalse(
            NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(
                "http://10.0.0.40:47991/api/webrtc/sessions"
            )
        )
        assertFalse(
            NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(
                "http://8.8.8.8:47991/vibepollo-bridge/ping"
            )
        )
    }

    @Test
    fun enforcesHttpsOnlyForDirectVibepollo47990Traffic() {
        assertTrue(
            NetworkBoundaryPolicy.isAllowedDirectVibepolloUrl(
                "https://10.0.0.40:47990/api/webrtc/capabilities"
            )
        )
        assertTrue(
            NetworkBoundaryPolicy.isAllowedDirectVibepolloUrl(
                "https://100.88.12.34:47990/api/apps"
            )
        )
        assertFalse(
            NetworkBoundaryPolicy.isAllowedDirectVibepolloUrl(
                "http://10.0.0.40:47990/api/apps"
            )
        )
        assertFalse(
            NetworkBoundaryPolicy.isAllowedDirectVibepolloUrl(
                "https://8.8.8.8:47990/api/apps"
            )
        )
    }

    @Test
    fun providesExpectedGigEAndTailscaleWanProfileDefaults() {
        val gige = StreamProfilePreset.forType(StreamProfileType.LOCAL_GIGE)
        assertEquals(80_000, gige.minBitrateKbps)
        assertEquals(150_000, gige.maxBitrateKbps)
        assertEquals(VideoPacingMode.LATENCY, gige.pacingMode)
        assertEquals(1500, gige.mtuBytes)

        val wan = StreamProfilePreset.forType(StreamProfileType.REMOTE_TAILSCALE_WAN)
        assertEquals(25_000, wan.minBitrateKbps)
        assertEquals(55_000, wan.maxBitrateKbps)
        assertEquals(VideoPacingMode.BALANCED, wan.pacingMode)
        assertEquals(1280, wan.mtuBytes)

        assertEquals(0, WebRtcDefaults.NETWORK_IGNORE_MASK_NONE)
    }
}
