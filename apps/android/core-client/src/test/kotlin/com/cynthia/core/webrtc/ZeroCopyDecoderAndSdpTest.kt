package com.cynthia.core.webrtc

import com.cynthia.core.model.VideoCodec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.webrtc.EncodedImage
import org.webrtc.VideoCodecInfo
import org.webrtc.VideoCodecStatus
import java.nio.ByteBuffer

class ZeroCopyDecoderAndSdpTest {

    @Test
    fun rejectsSoftwareDecodersAndAcceptsHardwareShieldAndGoogleTvDecoders() {
        assertTrue(HardwareCodecCatalog.isSoftwareCodecName("OMX.google.hevc.decoder"))
        assertTrue(HardwareCodecCatalog.isSoftwareCodecName("c2.android.hevc.decoder"))
        assertTrue(HardwareCodecCatalog.isSoftwareCodecName("OMX.SEC.hevc.sw.dec"))

        assertFalse(HardwareCodecCatalog.isSoftwareCodecName("OMX.Nvidia.h265.decode"))
        assertFalse(HardwareCodecCatalog.isSoftwareCodecName("c2.amlogic.hevc.decoder.awesome"))
        assertFalse(HardwareCodecCatalog.isSoftwareCodecName("c2.mtk.hevc.decoder.lowlatency"))
    }

    @Test
    fun advertisesHevcMain10Hdr10FirstAndCreatesZeroCopyDecoderWithoutSilentEglFallback() {
        val shieldDescriptors = listOf(
            HardwareDecoderDescriptor(
                codecName = "OMX.Nvidia.h265.decode",
                mimeType = HardwareCodecCatalog.MIME_HEVC,
                videoCodec = VideoCodec.HEVC,
                supportsMain10Hdr10 = true,
                supportsLowLatency = true,
            ),
            HardwareDecoderDescriptor(
                codecName = "OMX.Nvidia.h264.decode",
                mimeType = HardwareCodecCatalog.MIME_H264,
                videoCodec = VideoCodec.H264,
                supportsMain10Hdr10 = false,
                supportsLowLatency = true,
            ),
        )

        val surfaceProvider = HardwareVideoSurfaceProvider()
        val factory = ZeroCopyVideoDecoderFactory(
            surfaceProvider = surfaceProvider,
            preferHdr10Hevc = true,
            descriptorsProvider = { shieldDescriptors },
        )

        val codecs = factory.supportedCodecs
        assertTrue("Expected HEVC Main10 + HEVC Main + H264 entries", codecs.size >= 4)

        // First advertised codec must be H265 Main10 (profile-id=2, tier-flag=0)
        assertEquals("H265", codecs[0].name)
        assertEquals("2", codecs[0].params["profile-id"])
        assertEquals("0", codecs[0].params["tier-flag"])
        assertTrue(HardwareCodecCatalog.isMain10Params(codecs[0].params))

        // Second advertised codec is H265 Main 8-bit (profile-id=1)
        assertEquals("H265", codecs[1].name)
        assertEquals("1", codecs[1].params["profile-id"])
        assertFalse(HardwareCodecCatalog.isMain10Params(codecs[1].params))

        // Creating decoder for HEVC Main10 yields ZeroCopySurfaceVideoDecoder with HDR10 active
        val hdrDecoder = factory.createDecoder(codecs[0])
        assertNotNull(hdrDecoder)
        assertTrue(hdrDecoder is ZeroCopySurfaceVideoDecoder)
        assertTrue(hdrDecoder!!.implementationName.contains("ZeroCopySurface"))
        assertTrue(hdrDecoder.implementationName.contains("HDR10"))

        // Unsupported codec (e.g. AV1 on Shield) returns null rather than silently using software/EGL
        val unsupportedAv1 = factory.createDecoder(VideoCodecInfo("AV1", emptyMap(), emptyList()))
        assertNull(unsupportedAv1)
    }

    @Test
    fun sdpMungerPreservesMain10EnforcesMainTierApplies150MbpsGigEFloorAndSeparatesAudio() {
        val sampleSdp = listOf(
            "v=0",
            "m=video 9 UDP/TLS/RTP/SAVPF 96 97",
            "c=IN IP4 0.0.0.0",
            "a=extmap:5 ${SdpMunger.PLAYOUT_DELAY_URI}",
            "a=rtpmap:96 H265/90000",
            "a=fmtp:96 profile-id=2;tier-flag=1;level-id=153",
            "a=rtpmap:97 H264/90000",
            "a=fmtp:97 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=64002a",
            "m=audio 9 UDP/TLS/RTP/SAVPF 111",
            "a=msid:stream0 audio0",
            "a=ssrc:12345 msid:stream0 audio0",
        ).joinToString("\r\n") + "\r\n"

        val mainTier = SdpMunger.enforceHevcMainTier(sampleSdp)
        assertTrue(mainTier.contains("profile-id=2;tier-flag=0;level-id=153"))
        assertTrue(SdpMunger.isHevcMain10("profile-id=2;tier-flag=0;level-id=153"))

        val floored = SdpMunger.applyVideoBitrateFloor(mainTier, targetBitrateKbps = 150_000, width = 3840)
        assertTrue(floored.contains("b=AS:150000"))
        assertTrue(floored.contains("b=TIAS:150000000"))
        assertTrue(floored.contains("x-google-max-bitrate=150000;x-google-start-bitrate=127500;x-google-min-bitrate=105000"))
        // H.264 Level 4.2 (0x2a) upgraded to Level 5.1 (0x33) for 4K
        assertTrue(floored.contains("profile-level-id=640033"))

        val separated = SdpMunger.separateAudioSync(floored)
        assertTrue(separated.contains("a=msid:stream0-audio audio0"))
        assertTrue(separated.contains("a=ssrc:12345 msid:stream0-audio audio0"))

        assertTrue(SdpMunger.hasPlayoutDelayExtension(separated))
        val smooth = SdpMunger.declinePlayoutDelay(separated)
        assertFalse(SdpMunger.hasPlayoutDelayExtension(smooth))
    }

    @Test
    fun surfaceProviderDeliversSynchronousDetachNotifications() {
        val provider = HardwareVideoSurfaceProvider()
        var destroyedCount = 0
        val listener = object : HardwareVideoSurfaceProvider.Listener {
            override fun onSurfaceAvailable(surface: android.view.Surface, width: Int, height: Int) = Unit
            override fun onSurfaceDestroyed() {
                destroyedCount += 1
            }
        }
        provider.addListener(listener)
        assertNull(provider.currentSurface())
        provider.detachSurface()
        assertEquals(1, destroyedCount)
        provider.removeListener(listener)
        provider.detachSurface()
        assertEquals(1, destroyedCount)
    }

    @Test
    fun zeroCopyDecoderHandlesNullDecodeInfoFromWebRtcM150WithoutThrowing() {
        val descriptor = HardwareDecoderDescriptor(
            codecName = "OMX.Nvidia.h265.decode",
            mimeType = HardwareCodecCatalog.MIME_HEVC,
            videoCodec = VideoCodec.HEVC,
            supportsMain10Hdr10 = true,
            supportsLowLatency = true,
        )
        val decoder = ZeroCopySurfaceVideoDecoder(
            descriptor = descriptor,
            hdr10Expected = true,
            surfaceProvider = HardwareVideoSurfaceProvider(),
        )
        assertEquals(VideoCodecStatus.OK, decoder.initDecode(null, null))
        val image = EncodedImage.builder()
            .setBuffer(ByteBuffer.wrap(byteArrayOf(0, 0, 0, 1, 0x26, 0x01)), null)
            .setEncodedWidth(1920)
            .setEncodedHeight(1080)
            .setFrameType(EncodedImage.FrameType.VideoFrameKey)
            .createEncodedImage()
        // WebRTC M150 native VideoDecoderWrapper passes nullptr for DecodeInfo; must never throw NPE.
        assertEquals(VideoCodecStatus.OK, decoder.decode(image, null))
        assertEquals(VideoCodecStatus.OK, decoder.decode(null, null))
        assertEquals(VideoCodecStatus.OK, decoder.release())
    }
}
