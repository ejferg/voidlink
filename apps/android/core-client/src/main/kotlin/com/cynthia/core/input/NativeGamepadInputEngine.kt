package com.cynthia.core.input

import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

data class InputEngineOptions(
    val radialMenuHoldMs: Long = 500L,
    val multiControllerEnabled: Boolean = true,
    val emulatedGamepadType: Int = GamepadTypeCode.XBOX,
    val stickMouseSpeedLevel: Int = 15,
    val stickMouseCurve: StickMouseCurve = StickMouseCurve.BALANCED,
    val interceptBackKeyForRadialMenu: Boolean = true,
)

/**
 * High-rate event-driven native Kotlin `InputDevice` pipeline supporting P1–P4 controllers
 * (2019 Shield BT + 2015 Shield Pro / Google TV Streamer 2.4 GHz Razer Wolverine V3 Pro 8K dongle),
 * in-stream `KEYCODE_BACK` & `Start`-hold interception, per-device deadzones, Stick Mouse,
 * and modular rumble feedback — with zero 60 Hz polling throttling.
 */
class NativeGamepadInputEngine(
    private val sendJson: (String) -> Boolean,
    private val sendBinary: (ByteArray) -> Boolean,
    private val rumbleSink: RumbleSink? = null,
    private val onOpenRadialMenu: () -> Unit = {},
    private val clockMs: () -> Long = { System.currentTimeMillis() },
) {
    private data class TrackedController(
        val deviceId: Int,
        val slot: Int,
        val deviceName: String,
        val vendorId: Int,
        var profile: ControllerProfile,
        var announced: Boolean = false,
        var buttons: Int = 0,
        var lt: Int = 0,
        var rt: Int = 0,
        var lsX: Int = 0,
        var lsY: Int = 0,
        var rsX: Int = 0,
        var rsY: Int = 0,
        var startPressedAtMs: Long = 0L,
        var startHoldFired: Boolean = false,
        var lastSnapshot: GamepadStateSnapshot? = null,
    )

    private val controllers = ConcurrentHashMap<Int, TrackedController>()
    private val mouseMoveSeq = AtomicInteger(0)

    @Volatile
    var options: InputEngineOptions = InputEngineOptions()

    @Volatile
    var defaultInnerDeadzone: Float = 0.05f

    @Volatile
    var inputSuspended: Boolean = false

    private val _stickMouseEnabled = MutableStateFlow(false)
    val stickMouseEnabled: StateFlow<Boolean> = _stickMouseEnabled.asStateFlow()

    private val _connectedDevices = MutableStateFlow<List<String>>(emptyList())
    val connectedDevices: StateFlow<List<String>> = _connectedDevices.asStateFlow()

    private var cursorX: Float = 0.5f
    private var cursorY: Float = 0.5f
    private var mouseButtonsHeld: Int = 0
    private var lastMotionTimeMs: Long = 0L

    fun setStickMouseEnabled(enabled: Boolean) {
        if (_stickMouseEnabled.value == enabled) return
        _stickMouseEnabled.value = enabled
        val now = clockMs()
        if (!enabled) {
            releaseMouseButtons(now)
        } else {
            // Neutralize controller axes/buttons on host when entering Stick Mouse mode.
            for (ctrl in controllers.values) {
                if (ctrl.announced) {
                    val neutral = GamepadStateSnapshot(
                        slot = ctrl.slot,
                        activeMask = activeMask(),
                        buttons = 0,
                        gamepadType = options.emulatedGamepadType,
                    )
                    sendJson(VibepolloInputWire.encodeGamepadState(neutral, now))
                    ctrl.lastSnapshot = neutral
                }
            }
        }
    }

    fun toggleStickMouse(): Boolean {
        val next = !_stickMouseEnabled.value
        setStickMouseEnabled(next)
        return next
    }

    fun reannounceAll() {
        for (ctrl in controllers.values) {
            ctrl.announced = false
        }
    }

    fun setProfileForDevice(deviceId: Int, profile: ControllerProfile) {
        controllers[deviceId]?.profile = profile
    }

    /**
     * Updates the inner analog deadzone (clamped to `0.0..0.30`) for all currently tracked
     * controllers and future registrations, enabling live mid-stream tuning.
     */
    fun setGlobalInnerDeadzone(deadzone: Float) {
        val clamped = deadzone.coerceIn(0.0f, 0.30f)
        defaultInnerDeadzone = clamped
        for (ctrl in controllers.values) {
            ctrl.profile = ctrl.profile.copy(innerDeadzone = clamped)
        }
    }

    /**
     * Handles Android [KeyEvent] directly at native event rate (zero 60 Hz polling delay).
     * Returns `true` when consumed (including in-stream `KEYCODE_BACK` interception).
     */
    fun onKeyEvent(event: KeyEvent): Boolean {
        val action = event.action
        if (action != KeyEvent.ACTION_DOWN && action != KeyEvent.ACTION_UP) return false
        val isDown = action == KeyEvent.ACTION_DOWN
        val keyCode = event.keyCode

        // Never leak in-stream KEYCODE_BACK out of an active stream to exit the Activity.
        if (keyCode == KeyEvent.KEYCODE_BACK && options.interceptBackKeyForRadialMenu) {
            if (isDown && event.repeatCount == 0) {
                onOpenRadialMenu()
            }
            return true
        }

        val device = event.device
        val isGamepadKey = KeyEvent.isGamepadButton(keyCode) ||
            (device != null && isGamepadDevice(device) && isDpadKey(keyCode))
        if (!isGamepadKey) return false

        val ctrl = getOrRegisterController(
            deviceId = event.deviceId,
            deviceName = device?.name ?: "Gamepad ${event.deviceId}",
            vendorId = device?.vendorId ?: 0,
        ) ?: return false

        if (!options.multiControllerEnabled && ctrl.slot > 0) return false

        // Track Start hold (300..1200ms) for in-stream Radial Menu trigger on P1.
        if (ctrl.slot == 0 && keyCode == KeyEvent.KEYCODE_BUTTON_START) {
            val now = clockMs()
            if (isDown) {
                if (ctrl.startPressedAtMs == 0L) {
                    ctrl.startPressedAtMs = now
                    ctrl.startHoldFired = false
                } else if (!ctrl.startHoldFired && now - ctrl.startPressedAtMs >= options.radialMenuHoldMs) {
                    ctrl.startHoldFired = true
                    onOpenRadialMenu()
                    return true
                }
            } else {
                ctrl.startPressedAtMs = 0L
                ctrl.startHoldFired = false
            }
        }

        if (inputSuspended) return true

        val bit = mapAndroidKeyCodeToLimelightBit(keyCode, ctrl.profile.swapNintendoFaceButtons)
            ?: return false

        if (_stickMouseEnabled.value && ctrl.slot == 0) {
            return handleStickMouseKey(bit, isDown)
        }

        ctrl.buttons = if (isDown) (ctrl.buttons or bit) else (ctrl.buttons and bit.inv())
        flushControllerState(ctrl)
        return true
    }

    /**
     * Handles Android [MotionEvent] directly at native event rate (supports 1000 Hz+ USB dongles).
     */
    fun onGenericMotionEvent(event: MotionEvent): Boolean {
        val isJoystick = (event.source and InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK ||
            (event.source and InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD
        if (!isJoystick || event.action != MotionEvent.ACTION_MOVE) return false

        val device = event.device
        val ctrl = getOrRegisterController(
            deviceId = event.deviceId,
            deviceName = device?.name ?: "Gamepad ${event.deviceId}",
            vendorId = device?.vendorId ?: 0,
        ) ?: return false

        if (!options.multiControllerEnabled && ctrl.slot > 0) return false
        if (inputSuspended) return true

        val profile = ctrl.profile
        val rawLsX = AnalogDeadzoneMath.applyDeadzoneRange(
            event.getAxisValue(MotionEvent.AXIS_X),
            profile.innerDeadzone,
            profile.outerDeadzone,
        )
        val rawLsY = AnalogDeadzoneMath.applyDeadzoneRange(
            event.getAxisValue(MotionEvent.AXIS_Y),
            profile.innerDeadzone,
            profile.outerDeadzone,
        )
        val rawRsX = AnalogDeadzoneMath.applyDeadzoneRange(
            event.getAxisValue(MotionEvent.AXIS_Z).takeIf { it != 0f }
                ?: event.getAxisValue(MotionEvent.AXIS_RX),
            profile.innerDeadzone,
            profile.outerDeadzone,
        )
        val rawRsY = AnalogDeadzoneMath.applyDeadzoneRange(
            event.getAxisValue(MotionEvent.AXIS_RZ).takeIf { it != 0f }
                ?: event.getAxisValue(MotionEvent.AXIS_RY),
            profile.innerDeadzone,
            profile.outerDeadzone,
        )

        if (_stickMouseEnabled.value && ctrl.slot == 0) {
            return handleStickMouseMotion(rawLsX, rawLsY, rawRsX, rawRsY, profile)
        }

        val ltRaw = maxOf(
            event.getAxisValue(MotionEvent.AXIS_LTRIGGER),
            event.getAxisValue(MotionEvent.AXIS_BRAKE),
        )
        val rtRaw = maxOf(
            event.getAxisValue(MotionEvent.AXIS_RTRIGGER),
            event.getAxisValue(MotionEvent.AXIS_GAS),
        )
        val hatX = event.getAxisValue(MotionEvent.AXIS_HAT_X)
        val hatY = event.getAxisValue(MotionEvent.AXIS_HAT_Y)

        var dpadMask = ctrl.buttons and
            (LimelightButtons.DPAD_UP or LimelightButtons.DPAD_DOWN or
                LimelightButtons.DPAD_LEFT or LimelightButtons.DPAD_RIGHT).inv()
        if (hatX < -0.5f) dpadMask = dpadMask or LimelightButtons.DPAD_LEFT
        if (hatX > 0.5f) dpadMask = dpadMask or LimelightButtons.DPAD_RIGHT
        if (hatY < -0.5f) dpadMask = dpadMask or LimelightButtons.DPAD_UP
        if (hatY > 0.5f) dpadMask = dpadMask or LimelightButtons.DPAD_DOWN

        ctrl.buttons = dpadMask
        ctrl.lt = VibepolloInputWire.toUint8Trigger(ltRaw)
        ctrl.rt = VibepolloInputWire.toUint8Trigger(rtRaw)
        ctrl.lsX = VibepolloInputWire.toInt16Axis(rawLsX)
        // Android Y-down (-1 up, +1 down) -> Vibepollo Y-up (+32767 up, -32767 down)
        ctrl.lsY = VibepolloInputWire.toInt16Axis(-rawLsY)
        ctrl.rsX = VibepolloInputWire.toInt16Axis(rawRsX)
        ctrl.rsY = VibepolloInputWire.toInt16Axis(-rawRsY)

        flushControllerState(ctrl)
        return true
    }

    /** Routes incoming host `gamepad_feedback` JSON to the configured [RumbleSink]. */
    fun handleHostFeedbackJson(payload: String) {
        val feedback = VibepolloInputWire.parseHostFeedback(payload) ?: return
        if (feedback is HostGamepadFeedback.Rumble) {
            val ctrl = controllers.values.firstOrNull { it.slot == feedback.slot } ?: return
            rumbleSink?.rumble(
                slot = ctrl.slot,
                deviceId = ctrl.deviceId,
                strongMagnitude = feedback.strongMagnitude,
                weakMagnitude = feedback.weakMagnitude,
                profile = ctrl.profile,
            )
        }
    }

    /** Sends a Windows shortcut combo (e.g. `listOf("MetaLeft", "KeyD")`) over `"input"`. */
    fun sendKeyCombo(codes: List<String>): Boolean {
        if (codes.isEmpty()) return false
        val now = clockMs()
        val mods = KeyModifiersPayload(
            ctrl = codes.any { it == "ControlLeft" || it == "ControlRight" },
            shift = codes.any { it == "ShiftLeft" || it == "ShiftRight" },
            alt = codes.any { it == "AltLeft" || it == "AltRight" },
            meta = codes.any { it == "MetaLeft" || it == "MetaRight" },
        )
        var ok = true
        for (code in codes) {
            ok = sendJson(VibepolloInputWire.encodeKey(true, keyNameForDomCode(code), code, mods, now)) && ok
        }
        val emptyMods = KeyModifiersPayload()
        for (code in codes.asReversed()) {
            sendJson(VibepolloInputWire.encodeKey(false, keyNameForDomCode(code), code, emptyMods, now + 65L))
        }
        return ok
    }

    fun disconnectAll() {
        val now = clockMs()
        releaseMouseButtons(now)
        for (ctrl in controllers.values) {
            if (ctrl.announced) {
                sendJson(VibepolloInputWire.encodeGamepadDisconnect(ctrl.slot, 0, now))
            }
        }
        controllers.clear()
        _connectedDevices.value = emptyList()
        rumbleSink?.stopAll()
    }

    private fun handleStickMouseKey(bit: Int, isDown: Boolean): Boolean {
        val now = clockMs()
        when (bit) {
            LimelightButtons.A -> updateMouseButton(1, 0, isDown, now)
            LimelightButtons.B -> updateMouseButton(2, 2, isDown, now)
            LimelightButtons.X -> updateMouseButton(4, 1, isDown, now)
            LimelightButtons.DPAD_UP -> if (isDown) sendJson(
                VibepolloInputWire.encodeWheel(0.0, -1.0, cursorX.toDouble(), cursorY.toDouble(), now)
            )
            LimelightButtons.DPAD_DOWN -> if (isDown) sendJson(
                VibepolloInputWire.encodeWheel(0.0, 1.0, cursorX.toDouble(), cursorY.toDouble(), now)
            )
            LimelightButtons.DPAD_LEFT -> if (isDown) sendJson(
                VibepolloInputWire.encodeWheel(-1.0, 0.0, cursorX.toDouble(), cursorY.toDouble(), now)
            )
            LimelightButtons.DPAD_RIGHT -> if (isDown) sendJson(
                VibepolloInputWire.encodeWheel(1.0, 0.0, cursorX.toDouble(), cursorY.toDouble(), now)
            )
        }
        return true
    }

    private fun handleStickMouseMotion(
        lsX: Float,
        lsY: Float,
        rsX: Float,
        rsY: Float,
        profile: ControllerProfile,
    ): Boolean {
        val now = clockMs()
        val dtSec = if (lastMotionTimeMs > 0L) {
            ((now - lastMotionTimeMs).coerceIn(1L, 50L)) / 1000.0f
        } else {
            1.0f / 120.0f
        }
        lastMotionTimeMs = now

        val useLeft = (kotlin.math.abs(lsX) + kotlin.math.abs(lsY)) >= (kotlin.math.abs(rsX) + kotlin.math.abs(rsY))
        val sx = if (useLeft) lsX else rsX
        val sy = if (useLeft) lsY else rsY
        val (vx, vy) = AnalogDeadzoneMath.computeStickMouseVelocity(
            x = sx,
            y = sy,
            speedLevel = options.stickMouseSpeedLevel,
            profileMultiplier = profile.stickMouseSpeedMultiplier,
            curve = options.stickMouseCurve,
        )
        if (vx == 0.0f && vy == 0.0f) return true

        cursorX = (cursorX + vx * dtSec).coerceIn(0.0f, 1.0f)
        cursorY = (cursorY + vy * dtSec).coerceIn(0.0f, 1.0f)
        val seq = mouseMoveSeq.incrementAndGet()
        val sentBinary = sendBinary(VibepolloInputWire.encodeBinaryMouseMove(seq, cursorX, cursorY))
        if (!sentBinary) {
            sendJson(VibepolloInputWire.encodeMouseMoveJson(cursorX.toDouble(), cursorY.toDouble(), mouseButtonsHeld, now))
        }
        return true
    }

    private fun updateMouseButton(bit: Int, domButton: Int, isDown: Boolean, nowMs: Long) {
        val wasDown = (mouseButtonsHeld and bit) != 0
        if (isDown && !wasDown) {
            mouseButtonsHeld = mouseButtonsHeld or bit
            sendJson(VibepolloInputWire.encodeMouseButton(true, domButton, cursorX.toDouble(), cursorY.toDouble(), nowMs))
        } else if (!isDown && wasDown) {
            mouseButtonsHeld = mouseButtonsHeld and bit.inv()
            sendJson(VibepolloInputWire.encodeMouseButton(false, domButton, cursorX.toDouble(), cursorY.toDouble(), nowMs))
        }
    }

    private fun releaseMouseButtons(nowMs: Long) {
        if ((mouseButtonsHeld and 1) != 0) {
            sendJson(VibepolloInputWire.encodeMouseButton(false, 0, cursorX.toDouble(), cursorY.toDouble(), nowMs))
        }
        if ((mouseButtonsHeld and 2) != 0) {
            sendJson(VibepolloInputWire.encodeMouseButton(false, 2, cursorX.toDouble(), cursorY.toDouble(), nowMs))
        }
        if ((mouseButtonsHeld and 4) != 0) {
            sendJson(VibepolloInputWire.encodeMouseButton(false, 1, cursorX.toDouble(), cursorY.toDouble(), nowMs))
        }
        mouseButtonsHeld = 0
    }

    private fun flushControllerState(ctrl: TrackedController) {
        val now = clockMs()
        if (!ctrl.announced) {
            val sent = sendJson(
                VibepolloInputWire.encodeGamepadConnect(
                    slot = ctrl.slot,
                    gamepadType = options.emulatedGamepadType,
                    tsMs = now,
                )
            )
            if (!sent) return
            ctrl.announced = true
        }

        val snap = GamepadStateSnapshot(
            slot = ctrl.slot,
            activeMask = activeMask(),
            buttons = ctrl.buttons,
            gamepadType = options.emulatedGamepadType,
            lt = ctrl.lt,
            rt = ctrl.rt,
            lsX = ctrl.lsX,
            lsY = ctrl.lsY,
            rsX = ctrl.rsX,
            rsY = ctrl.rsY,
        )
        if (snap == ctrl.lastSnapshot) return
        if (sendJson(VibepolloInputWire.encodeGamepadState(snap, now))) {
            ctrl.lastSnapshot = snap
        }
    }

    private fun getOrRegisterController(
        deviceId: Int,
        deviceName: String,
        vendorId: Int,
    ): TrackedController? {
        controllers[deviceId]?.let { return it }
        val usedSlots = controllers.values.map { it.slot }.toSet()
        val freeSlot = (0..3).firstOrNull { it !in usedSlots } ?: return null
        val created = TrackedController(
            deviceId = deviceId,
            slot = freeSlot,
            deviceName = deviceName,
            vendorId = vendorId,
            profile = ControllerProfile.defaultForDevice(deviceName, vendorId)
                .copy(innerDeadzone = defaultInnerDeadzone),
        )
        controllers[deviceId] = created
        _connectedDevices.value = controllers.values.sortedBy { it.slot }.map { it.deviceName }
        return created
    }

    private fun activeMask(): Int {
        var mask = 0
        for (ctrl in controllers.values) {
            if (!options.multiControllerEnabled && ctrl.slot > 0) continue
            mask = mask or (1 shl ctrl.slot)
        }
        return mask
    }

    companion object {
        fun isGamepadDevice(device: InputDevice): Boolean {
            val sources = device.sources
            return (sources and InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD ||
                (sources and InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK
        }

        private fun isDpadKey(keyCode: Int): Boolean = when (keyCode) {
            KeyEvent.KEYCODE_DPAD_UP,
            KeyEvent.KEYCODE_DPAD_DOWN,
            KeyEvent.KEYCODE_DPAD_LEFT,
            KeyEvent.KEYCODE_DPAD_RIGHT,
            -> true

            else -> false
        }

        fun mapAndroidKeyCodeToLimelightBit(
            keyCode: Int,
            swapNintendoFaceButtons: Boolean = false,
        ): Int? = when (keyCode) {
            KeyEvent.KEYCODE_BUTTON_A -> if (swapNintendoFaceButtons) LimelightButtons.B else LimelightButtons.A
            KeyEvent.KEYCODE_BUTTON_B -> if (swapNintendoFaceButtons) LimelightButtons.A else LimelightButtons.B
            KeyEvent.KEYCODE_BUTTON_X -> if (swapNintendoFaceButtons) LimelightButtons.Y else LimelightButtons.X
            KeyEvent.KEYCODE_BUTTON_Y -> if (swapNintendoFaceButtons) LimelightButtons.X else LimelightButtons.Y
            KeyEvent.KEYCODE_BUTTON_L1 -> LimelightButtons.LB
            KeyEvent.KEYCODE_BUTTON_R1 -> LimelightButtons.RB
            KeyEvent.KEYCODE_BUTTON_THUMBL -> LimelightButtons.LEFT_STICK
            KeyEvent.KEYCODE_BUTTON_THUMBR -> LimelightButtons.RIGHT_STICK
            KeyEvent.KEYCODE_BUTTON_START -> LimelightButtons.START
            KeyEvent.KEYCODE_BUTTON_SELECT -> LimelightButtons.BACK
            KeyEvent.KEYCODE_BUTTON_MODE -> LimelightButtons.GUIDE
            KeyEvent.KEYCODE_DPAD_UP -> LimelightButtons.DPAD_UP
            KeyEvent.KEYCODE_DPAD_DOWN -> LimelightButtons.DPAD_DOWN
            KeyEvent.KEYCODE_DPAD_LEFT -> LimelightButtons.DPAD_LEFT
            KeyEvent.KEYCODE_DPAD_RIGHT -> LimelightButtons.DPAD_RIGHT
            else -> null
        }

        fun keyNameForDomCode(code: String): String = when {
            code == "MetaLeft" || code == "MetaRight" -> "Meta"
            code == "ControlLeft" || code == "ControlRight" -> "Control"
            code == "ShiftLeft" || code == "ShiftRight" -> "Shift"
            code == "AltLeft" || code == "AltRight" -> "Alt"
            code == "Space" -> " "
            code.startsWith("Key") && code.length == 4 -> code[3].lowercase()
            code.startsWith("Digit") && code.length == 6 -> code[5].toString()
            else -> code
        }
    }
}
