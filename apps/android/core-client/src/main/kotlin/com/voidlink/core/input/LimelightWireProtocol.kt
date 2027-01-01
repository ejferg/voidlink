package com.voidlink.core.input

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlin.math.roundToInt

/**
 * Moonlight / Limelight button bitmask expected by Vibepollo `src/webrtc_stream.cpp`
 * (100% parity with `packages/client-ui/src/input/gamepad-engine.js`).
 */
object LimelightButtons {
    const val DPAD_UP: Int = 0x0001
    const val DPAD_DOWN: Int = 0x0002
    const val DPAD_LEFT: Int = 0x0004
    const val DPAD_RIGHT: Int = 0x0008
    const val START: Int = 0x0010
    const val BACK: Int = 0x0020
    const val LEFT_STICK: Int = 0x0040
    const val RIGHT_STICK: Int = 0x0080
    const val LB: Int = 0x0100
    const val RB: Int = 0x0200
    const val GUIDE: Int = 0x0400
    const val A: Int = 0x1000
    const val B: Int = 0x2000
    const val X: Int = 0x4000
    const val Y: Int = 0x8000
    const val PADDLE1: Int = 0x010000
    const val PADDLE2: Int = 0x020000
    const val PADDLE3: Int = 0x040000
    const val PADDLE4: Int = 0x080000
    const val TOUCHPAD: Int = 0x100000
    const val MISC: Int = 0x200000

    const val STANDARD_SUPPORTED_MASK: Int =
        DPAD_UP or DPAD_DOWN or DPAD_LEFT or DPAD_RIGHT or
            START or BACK or LEFT_STICK or RIGHT_STICK or
            LB or RB or GUIDE or A or B or X or Y
}

object GamepadTypeCode {
    const val UNKNOWN: Int = 0
    const val XBOX: Int = 1
    const val PLAYSTATION: Int = 2
    const val NINTENDO: Int = 3
}

data class GamepadStateSnapshot(
    val slot: Int,
    val activeMask: Int,
    val buttons: Int,
    val gamepadType: Int = GamepadTypeCode.XBOX,
    val capabilities: Int = 0x01,
    val supportedButtons: Int = LimelightButtons.STANDARD_SUPPORTED_MASK,
    val lt: Int = 0,
    val rt: Int = 0,
    val lsX: Int = 0,
    val lsY: Int = 0,
    val rsX: Int = 0,
    val rsY: Int = 0,
)

@Serializable
data class KeyModifiersPayload(
    val alt: Boolean = false,
    val ctrl: Boolean = false,
    val shift: Boolean = false,
    val meta: Boolean = false,
)

sealed interface HostGamepadFeedback {
    data class Rumble(
        val slot: Int,
        val lowFreq: Int,
        val highFreq: Int,
    ) : HostGamepadFeedback {
        val strongMagnitude: Float get() = (lowFreq.coerceIn(0, 65535)) / 65535.0f
        val weakMagnitude: Float get() = (highFreq.coerceIn(0, 65535)) / 65535.0f
    }

    data class TriggerRumble(
        val slot: Int,
        val left: Int,
        val right: Int,
    ) : HostGamepadFeedback
}

/**
 * Encodes client->host WebRTC `"input"` DataChannel messages (JSON + 7-byte binary
 * `mouse_move` fast-path) and decodes host->client `gamepad_feedback` payloads.
 */
object VibepolloInputWire {
    const val BINARY_MOUSE_MOVE_TYPE: Byte = 1
    const val BINARY_MOUSE_MOVE_SIZE: Int = 7

    private val json = Json {
        encodeDefaults = true
        ignoreUnknownKeys = true
    }

    @Serializable
    private data class GamepadConnectMsg(
        val type: String = "gamepad_connect",
        val id: Int,
        val gamepadType: Int,
        val capabilities: Int,
        val supportedButtons: Int,
        val ts: Long,
    )

    @Serializable
    private data class GamepadStateMsg(
        val type: String = "gamepad_state",
        val id: Int,
        val activeMask: Int,
        val buttons: Int,
        val gamepadType: Int,
        val capabilities: Int,
        val supportedButtons: Int,
        val lt: Int,
        val rt: Int,
        val lsX: Int,
        val lsY: Int,
        val rsX: Int,
        val rsY: Int,
        val ts: Long,
    )

    @Serializable
    private data class GamepadDisconnectMsg(
        val type: String = "gamepad_disconnect",
        val id: Int,
        val activeMask: Int,
        val ts: Long,
    )

    @Serializable
    private data class MouseMoveMsg(
        val type: String = "mouse_move",
        val x: Double,
        val y: Double,
        val buttons: Int,
        val modifiers: KeyModifiersPayload = KeyModifiersPayload(),
        val ts: Long,
    )

    @Serializable
    private data class MouseButtonMsg(
        val type: String,
        val button: Int,
        val x: Double,
        val y: Double,
        val modifiers: KeyModifiersPayload = KeyModifiersPayload(),
        val ts: Long,
    )

    @Serializable
    private data class WheelMsg(
        val type: String = "wheel",
        val dx: Double,
        val dy: Double,
        val x: Double,
        val y: Double,
        val modifiers: KeyModifiersPayload = KeyModifiersPayload(),
        val ts: Long,
    )

    @Serializable
    private data class KeyEventMsg(
        val type: String,
        val key: String,
        val code: String,
        val repeat: Boolean = false,
        val modifiers: KeyModifiersPayload = KeyModifiersPayload(),
        val ts: Long,
    )

    fun toInt16Axis(normalized: Float): Int =
        (normalized.coerceIn(-1.0f, 1.0f) * 32767.0f).roundToInt()

    fun toUint8Trigger(normalized: Float): Int =
        (normalized.coerceIn(0.0f, 1.0f) * 255.0f).roundToInt()

    fun encodeGamepadConnect(
        slot: Int,
        gamepadType: Int,
        capabilities: Int = 0x01,
        supportedButtons: Int = LimelightButtons.STANDARD_SUPPORTED_MASK,
        tsMs: Long,
    ): String = json.encodeToString(
        GamepadConnectMsg(
            id = slot.coerceIn(0, 3),
            gamepadType = gamepadType,
            capabilities = capabilities,
            supportedButtons = supportedButtons,
            ts = tsMs,
        )
    )

    fun encodeGamepadState(snapshot: GamepadStateSnapshot, tsMs: Long): String =
        json.encodeToString(
            GamepadStateMsg(
                id = snapshot.slot.coerceIn(0, 3),
                activeMask = snapshot.activeMask,
                buttons = snapshot.buttons,
                gamepadType = snapshot.gamepadType,
                capabilities = snapshot.capabilities,
                supportedButtons = snapshot.supportedButtons,
                lt = snapshot.lt.coerceIn(0, 255),
                rt = snapshot.rt.coerceIn(0, 255),
                lsX = snapshot.lsX.coerceIn(-32768, 32767),
                lsY = snapshot.lsY.coerceIn(-32768, 32767),
                rsX = snapshot.rsX.coerceIn(-32768, 32767),
                rsY = snapshot.rsY.coerceIn(-32768, 32767),
                ts = tsMs,
            )
        )

    fun encodeGamepadDisconnect(slot: Int, activeMask: Int, tsMs: Long): String =
        json.encodeToString(
            GamepadDisconnectMsg(
                id = slot.coerceIn(0, 3),
                activeMask = activeMask,
                ts = tsMs,
            )
        )

    /**
     * Encodes Vibepollo's 7-byte little-endian binary `mouse_move` packet (`webrtc_stream.cpp`):
     * `[0x01, seqLo, seqHi, xU16Lo, xU16Hi, yU16Lo, yU16Hi]`.
     */
    fun encodeBinaryMouseMove(seq: Int, xNorm: Float, yNorm: Float): ByteArray {
        val xU16 = (xNorm.coerceIn(0.0f, 1.0f) * 65535.0f).roundToInt() and 0xFFFF
        val yU16 = (yNorm.coerceIn(0.0f, 1.0f) * 65535.0f).roundToInt() and 0xFFFF
        val s = seq and 0xFFFF
        return byteArrayOf(
            BINARY_MOUSE_MOVE_TYPE,
            (s and 0xFF).toByte(),
            ((s ushr 8) and 0xFF).toByte(),
            (xU16 and 0xFF).toByte(),
            ((xU16 ushr 8) and 0xFF).toByte(),
            (yU16 and 0xFF).toByte(),
            ((yU16 ushr 8) and 0xFF).toByte(),
        )
    }

    fun encodeMouseMoveJson(xNorm: Double, yNorm: Double, buttons: Int, tsMs: Long): String =
        json.encodeToString(MouseMoveMsg(x = xNorm, y = yNorm, buttons = buttons, ts = tsMs))

    fun encodeMouseButton(down: Boolean, button: Int, xNorm: Double, yNorm: Double, tsMs: Long): String =
        json.encodeToString(
            MouseButtonMsg(
                type = if (down) "mouse_down" else "mouse_up",
                button = button,
                x = xNorm,
                y = yNorm,
                ts = tsMs,
            )
        )

    fun encodeWheel(dx: Double, dy: Double, xNorm: Double, yNorm: Double, tsMs: Long): String =
        json.encodeToString(WheelMsg(dx = dx, dy = dy, x = xNorm, y = yNorm, ts = tsMs))

    fun encodeKey(
        down: Boolean,
        key: String,
        code: String,
        modifiers: KeyModifiersPayload = KeyModifiersPayload(),
        tsMs: Long,
    ): String = json.encodeToString(
        KeyEventMsg(
            type = if (down) "key_down" else "key_up",
            key = key,
            code = code,
            modifiers = modifiers,
            ts = tsMs,
        )
    )

    fun parseHostFeedback(payload: String): HostGamepadFeedback? {
        val obj = runCatching { json.parseToJsonElement(payload) as? JsonObject }.getOrNull()
            ?: return null
        if (obj["type"]?.jsonPrimitive?.content != "gamepad_feedback") return null
        val slot = obj["id"]?.jsonPrimitive?.intOrNull ?: 0
        return when (obj["event"]?.jsonPrimitive?.content) {
            "rumble" -> HostGamepadFeedback.Rumble(
                slot = slot,
                lowFreq = obj["lowfreq"]?.jsonPrimitive?.intOrNull ?: 0,
                highFreq = obj["highfreq"]?.jsonPrimitive?.intOrNull ?: 0,
            )

            "rumble_triggers" -> HostGamepadFeedback.TriggerRumble(
                slot = slot,
                left = obj["left"]?.jsonPrimitive?.intOrNull ?: 0,
                right = obj["right"]?.jsonPrimitive?.intOrNull ?: 0,
            )

            else -> null
        }
    }
}
