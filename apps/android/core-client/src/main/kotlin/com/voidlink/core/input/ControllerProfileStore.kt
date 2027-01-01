package com.voidlink.core.input

import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.pow

@Serializable
enum class StickMouseCurve(val exponent: Double) {
    LINEAR(1.0),
    BALANCED(1.6),
    PRECISION(2.0),
}

@Serializable
enum class ControllerPresetId(val label: String) {
    STANDARD("Standard / Xbox"),
    RAZER_WOLVERINE_24G("Razer Wolverine V3 Pro (2.4GHz USB)"),
    PLAYSTATION("PlayStation (DualSense / DualShock)"),
    NINTENDO("Nintendo (A/B & X/Y Swap)"),
}

@Serializable
data class ControllerProfile(
    val preset: ControllerPresetId = ControllerPresetId.STANDARD,
    val innerDeadzone: Float = 0.08f,
    val outerDeadzone: Float = 0.98f,
    val rumbleGain: Float = 1.0f,
    val rumbleSwap: Boolean = false,
    val swapNintendoFaceButtons: Boolean = false,
    val stickMouseSpeedMultiplier: Float = 1.0f,
) {
    companion object {
        const val VENDOR_ID_RAZER: Int = 0x1532
        const val VENDOR_ID_MICROSOFT: Int = 0x045E
        const val VENDOR_ID_SONY: Int = 0x054C
        const val VENDOR_ID_NINTENDO: Int = 0x057E

        fun defaultForDevice(deviceName: String, vendorId: Int = 0): ControllerProfile {
            val lower = deviceName.lowercase()
            return when {
                vendorId == VENDOR_ID_RAZER || lower.contains("razer") || lower.contains("wolverine") ->
                    ControllerProfile(
                        preset = ControllerPresetId.RAZER_WOLVERINE_24G,
                        innerDeadzone = 0.05f,
                        outerDeadzone = 0.98f,
                        stickMouseSpeedMultiplier = 1.15f,
                    )

                vendorId == VENDOR_ID_NINTENDO || lower.contains("nintendo") || lower.contains("switch") ->
                    ControllerProfile(
                        preset = ControllerPresetId.NINTENDO,
                        innerDeadzone = 0.08f,
                        outerDeadzone = 0.98f,
                        swapNintendoFaceButtons = true,
                    )

                vendorId == VENDOR_ID_SONY || lower.contains("dualsense") || lower.contains("dualshock") ->
                    ControllerProfile(
                        preset = ControllerPresetId.PLAYSTATION,
                        innerDeadzone = 0.07f,
                        outerDeadzone = 0.98f,
                    )

                else -> ControllerProfile(preset = ControllerPresetId.STANDARD)
            }
        }
    }
}

object AnalogDeadzoneMath {
    /**
     * Applies inner/outer deadzone rescaling with exact parity to
     * `packages/client-ui/src/input/gamepad-profiles.js`.
     */
    fun applyDeadzoneRange(value: Float, innerDeadzone: Float, outerDeadzone: Float): Float {
        val inner = innerDeadzone.coerceIn(0.0f, 0.45f)
        val outer = outerDeadzone.coerceIn(inner + 0.05f, 1.0f)
        val magnitude = abs(value)
        if (magnitude <= inner) return 0.0f
        if (magnitude >= outer) return if (value < 0f) -1.0f else 1.0f
        val scaled = (magnitude - inner) / (outer - inner)
        return if (value < 0f) -scaled else scaled
    }

    /**
     * Computes normalized pointer velocity (screen units/sec) matching
     * `computeStickMouseVelocity` in `packages/client-ui/src/input/gamepad-engine.js`.
     */
    fun computeStickMouseVelocity(
        x: Float,
        y: Float,
        speedLevel: Int = 15,
        profileMultiplier: Float = 1.0f,
        curve: StickMouseCurve = StickMouseCurve.BALANCED,
    ): Pair<Float, Float> {
        val mag = hypot(x.toDouble(), y.toDouble()).coerceAtMost(1.0)
        if (mag <= 0.001) return 0.0f to 0.0f
        val speedMul = (speedLevel.coerceIn(5, 40) / 15.0) * profileMultiplier.coerceIn(0.3f, 2.5f)
        val curvedMag = mag.pow(curve.exponent)
        val velocity = (0.08 * mag + 0.92 * curvedMag) * 0.72 * speedMul
        return ((x / mag) * velocity).toFloat() to ((y / mag) * velocity).toFloat()
    }
}
