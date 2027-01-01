package com.voidlink.core.input

import android.media.AudioFormat
import android.view.KeyEvent
import com.voidlink.core.audio.AudioChannelLayout
import com.voidlink.core.audio.OpusSdpTuner
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AudioAndInputPipelineTest {

    @Test
    fun mapsStereoAndMultichannelEarCAudioLayoutsAndTunesOpusSdp() {
        val stereo = AudioChannelLayout.fromChannelCount(2)
        assertEquals(AudioFormat.CHANNEL_OUT_STEREO, stereo.androidChannelOutMask)
        assertEquals(4, stereo.frameSizeBytes)

        val surround51 = AudioChannelLayout.fromChannelCount(6)
        assertEquals(AudioFormat.CHANNEL_OUT_5POINT1, surround51.androidChannelOutMask)
        assertEquals(12, surround51.frameSizeBytes)
        assertEquals(11_520, surround51.targetBufferBytes(20))

        val surround71 = AudioChannelLayout.fromChannelCount(8)
        assertEquals(AudioFormat.CHANNEL_OUT_7POINT1_SURROUND, surround71.androidChannelOutMask)
        assertEquals(16, surround71.frameSizeBytes)

        val sdp = listOf(
            "v=0",
            "m=audio 9 UDP/TLS/RTP/SAVPF 111",
            "a=rtpmap:111 opus/48000/2",
            "a=fmtp:111 minptime=10;useinbandfec=1",
        ).joinToString("\r\n")
        val tuned51 = OpusSdpTuner.tuneOpusFmtp(sdp, surround51)
        assertTrue(tuned51.contains("maxaveragebitrate=384000"))
        assertTrue(tuned51.contains("usedtx=0"))
        assertTrue(tuned51.contains("maxplaybackrate=48000"))
        assertTrue(tuned51.contains("stereo=1"))

        val tuned71 = OpusSdpTuner.tuneOpusFmtp(sdp, surround71)
        assertTrue(tuned71.contains("maxaveragebitrate=512000"))
    }

    @Test
    fun encodesLimelightP1ToP4StateAnd7ByteBinaryMouseMoveAndRumbleReport() {
        val snapshot = GamepadStateSnapshot(
            slot = 2, // P3
            activeMask = 0b0101,
            buttons = LimelightButtons.A or LimelightButtons.LB or LimelightButtons.DPAD_UP,
            lt = VibepolloInputWire.toUint8Trigger(0.5f),
            rt = VibepolloInputWire.toUint8Trigger(1.0f),
            lsX = VibepolloInputWire.toInt16Axis(-1.0f),
            lsY = VibepolloInputWire.toInt16Axis(1.0f),
        )
        val encoded = VibepolloInputWire.encodeGamepadState(snapshot, tsMs = 1234L)
        assertTrue(encoded.contains("\"type\":\"gamepad_state\""))
        assertTrue(encoded.contains("\"id\":2"))
        assertTrue(encoded.contains("\"activeMask\":5"))
        assertTrue(encoded.contains("\"buttons\":${LimelightButtons.A or LimelightButtons.LB or LimelightButtons.DPAD_UP}"))
        assertTrue(encoded.contains("\"rt\":255"))
        assertTrue(encoded.contains("\"lsX\":-32767"))
        assertTrue(encoded.contains("\"lsY\":32767"))

        // 7-byte little-endian binary mouse_move fast-path
        val packet = VibepolloInputWire.encodeBinaryMouseMove(seq = 0x0102, xNorm = 1.0f, yNorm = 0.0f)
        assertEquals(VibepolloInputWire.BINARY_MOUSE_MOVE_SIZE, packet.size)
        assertEquals(0x01.toByte(), packet[0])
        assertEquals(0x02.toByte(), packet[1])
        assertEquals(0x01.toByte(), packet[2])
        assertEquals(0xFF.toByte(), packet[3])
        assertEquals(0xFF.toByte(), packet[4])
        assertEquals(0x00.toByte(), packet[5])
        assertEquals(0x00.toByte(), packet[6])

        // Host rumble feedback parsing & 8-byte XInput USB HID report
        val feedback = VibepolloInputWire.parseHostFeedback(
            """{"type":"gamepad_feedback","id":0,"event":"rumble","lowfreq":65535,"highfreq":32768}"""
        ) as? HostGamepadFeedback.Rumble
        assertNotNull(feedback)
        assertEquals(1.0f, feedback!!.strongMagnitude, 0.001f)
        assertEquals(0.5f, feedback.weakMagnitude, 0.01f)

        val usbReport = UsbHidRumbleBridge.buildXInputRumbleReport(1.0f, 0.5f)
        assertEquals(8, usbReport.size)
        assertEquals(0x08.toByte(), usbReport[1])
        assertEquals(0xFF.toByte(), usbReport[3])
        assertEquals(128, usbReport[4].toInt() and 0xFF)
    }

    @Test
    fun deadzonesStickMouseVelocityRazerPresetAndNintendoSwapWorkAccurately() {
        val razer = ControllerProfile.defaultForDevice("Razer Wolverine V3 Pro 8K", ControllerProfile.VENDOR_ID_RAZER)
        assertEquals(ControllerPresetId.RAZER_WOLVERINE_24G, razer.preset)
        assertEquals(0.05f, razer.innerDeadzone, 0.0001f)
        assertEquals(1.15f, razer.stickMouseSpeedMultiplier, 0.0001f)

        val nintendo = ControllerProfile.defaultForDevice("Nintendo Switch Pro Controller", ControllerProfile.VENDOR_ID_NINTENDO)
        assertTrue(nintendo.swapNintendoFaceButtons)
        assertEquals(
            LimelightButtons.B,
            NativeGamepadInputEngine.mapAndroidKeyCodeToLimelightBit(KeyEvent.KEYCODE_BUTTON_A, swapNintendoFaceButtons = true),
        )
        assertEquals(
            LimelightButtons.A,
            NativeGamepadInputEngine.mapAndroidKeyCodeToLimelightBit(KeyEvent.KEYCODE_BUTTON_A, swapNintendoFaceButtons = false),
        )

        // Deadzone clamping & linear rescaling
        assertEquals(0.0f, AnalogDeadzoneMath.applyDeadzoneRange(0.04f, 0.05f, 0.98f), 0.0001f)
        assertEquals(1.0f, AnalogDeadzoneMath.applyDeadzoneRange(0.99f, 0.05f, 0.98f), 0.0001f)
        assertEquals(-1.0f, AnalogDeadzoneMath.applyDeadzoneRange(-0.99f, 0.05f, 0.98f), 0.0001f)
        val mid = AnalogDeadzoneMath.applyDeadzoneRange(0.515f, 0.05f, 0.98f)
        assertEquals(0.5f, mid, 0.005f)

        // Stick Mouse acceleration curves: precision < balanced < linear at mid deflection
        val (vxLinear, _) = AnalogDeadzoneMath.computeStickMouseVelocity(0.5f, 0.0f, 15, 1.0f, StickMouseCurve.LINEAR)
        val (vxBalanced, _) = AnalogDeadzoneMath.computeStickMouseVelocity(0.5f, 0.0f, 15, 1.0f, StickMouseCurve.BALANCED)
        val (vxPrecision, _) = AnalogDeadzoneMath.computeStickMouseVelocity(0.5f, 0.0f, 15, 1.0f, StickMouseCurve.PRECISION)
        assertTrue(vxPrecision < vxBalanced && vxBalanced < vxLinear)
    }

    @Test
    fun sendsWindowsShortcutComboAndTogglesStickMouseCleanly() {
        val jsonMessages = ArrayList<String>()
        val engine = NativeGamepadInputEngine(
            sendJson = { jsonMessages.add(it); true },
            sendBinary = { true },
            clockMs = { 5_000L },
        )

        assertFalse(engine.stickMouseEnabled.value)
        assertTrue(engine.toggleStickMouse())
        assertTrue(engine.stickMouseEnabled.value)

        assertTrue(engine.sendKeyCombo(listOf("MetaLeft", "KeyD")))
        assertEquals(4, jsonMessages.size)
        assertTrue(jsonMessages[0].contains("\"type\":\"key_down\"") && jsonMessages[0].contains("\"code\":\"MetaLeft\""))
        assertTrue(jsonMessages[1].contains("\"type\":\"key_down\"") && jsonMessages[1].contains("\"code\":\"KeyD\""))
        assertTrue(jsonMessages[2].contains("\"type\":\"key_up\"") && jsonMessages[2].contains("\"code\":\"KeyD\""))
        assertTrue(jsonMessages[3].contains("\"type\":\"key_up\"") && jsonMessages[3].contains("\"code\":\"MetaLeft\""))
    }
}
