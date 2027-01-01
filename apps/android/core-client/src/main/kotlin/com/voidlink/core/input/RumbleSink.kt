package com.voidlink.core.input

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbManager
import android.os.Build
import android.os.CombinedVibration
import android.os.VibrationEffect
import android.view.InputDevice
import kotlin.math.roundToInt

/**
 * Modular haptic feedback sink so Bluetooth controllers (`InputDevice.vibratorManager`)
 * and 2.4 GHz USB dongles (`UsbManager` HID/XInput interrupt OUT) plug into the same pipeline.
 */
interface RumbleSink {
    fun rumble(
        slot: Int,
        deviceId: Int,
        strongMagnitude: Float,
        weakMagnitude: Float,
        profile: ControllerProfile,
    )

    fun stopAll()
}

/**
 * Android framework rumble sink using `InputDevice.vibratorManager` (API 31+ dual-motor)
 * with fallback to `InputDevice.vibrator` for Bluetooth controllers (e.g., 2019 Shield BT).
 */
class AndroidInputDeviceRumbleSink : RumbleSink {
    companion object {
        private const val RUMBLE_DURATION_MS: Long = 2_000L
    }

    override fun rumble(
        slot: Int,
        deviceId: Int,
        strongMagnitude: Float,
        weakMagnitude: Float,
        profile: ControllerProfile,
    ) {
        val device = InputDevice.getDevice(deviceId) ?: return
        val strong = ((if (profile.rumbleSwap) weakMagnitude else strongMagnitude) * profile.rumbleGain)
            .coerceIn(0.0f, 1.0f)
        val weak = ((if (profile.rumbleSwap) strongMagnitude else weakMagnitude) * profile.rumbleGain)
            .coerceIn(0.0f, 1.0f)

        val strongAmp = (strong * 255.0f).roundToInt().coerceIn(0, 255)
        val weakAmp = (weak * 255.0f).roundToInt().coerceIn(0, 255)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val vm = device.vibratorManager
            val ids = vm.vibratorIds
            if (ids.isEmpty()) return
            if (strongAmp == 0 && weakAmp == 0) {
                runCatching { vm.cancel() }
                return
            }
            val parallel = CombinedVibration.startParallel()
            if (ids.size >= 2) {
                if (strongAmp > 0) {
                    parallel.addVibrator(ids[0], VibrationEffect.createOneShot(RUMBLE_DURATION_MS, strongAmp))
                }
                if (weakAmp > 0) {
                    parallel.addVibrator(ids[1], VibrationEffect.createOneShot(RUMBLE_DURATION_MS, weakAmp))
                }
            } else {
                val combined = maxOf(strongAmp, weakAmp).coerceAtLeast(1)
                parallel.addVibrator(ids[0], VibrationEffect.createOneShot(RUMBLE_DURATION_MS, combined))
            }
            runCatching { vm.vibrate(parallel.combine()) }
        } else {
            @Suppress("DEPRECATION")
            val vibrator = device.vibrator
            if (!vibrator.hasVibrator()) return
            val combined = maxOf(strongAmp, weakAmp)
            if (combined == 0) {
                runCatching { vibrator.cancel() }
            } else {
                runCatching {
                    vibrator.vibrate(VibrationEffect.createOneShot(RUMBLE_DURATION_MS, combined))
                }
            }
        }
    }

    override fun stopAll() = Unit
}

/**
 * Optional `UsbManager` HID/XInput rumble bridge for 2.4 GHz USB dongles (such as the
 * Razer Wolverine V3 Pro 8K dongle on 2015 Shield Pro & Google TV Streamer 4K).
 *
 * Fails gracefully when USB permission has not been granted yet, never crashing input flow.
 */
class UsbHidRumbleBridge(
    context: Context,
) : RumbleSink {
    companion object {
        const val ACTION_USB_PERMISSION: String = "com.voidlink.tv.USB_RUMBLE_PERMISSION"
        private const val TRANSFER_TIMEOUT_MS: Int = 50

        val SUPPORTED_USB_VENDORS: Set<Int> = setOf(
            ControllerProfile.VENDOR_ID_RAZER,
            ControllerProfile.VENDOR_ID_MICROSOFT,
        )

        /** Standard 8-byte XInput-over-USB rumble report (`0x00, 0x08, 0x00, strong, weak, 0, 0, 0`). */
        fun buildXInputRumbleReport(strongMagnitude: Float, weakMagnitude: Float): ByteArray {
            val strongByte = (strongMagnitude.coerceIn(0.0f, 1.0f) * 255.0f).roundToInt().toByte()
            val weakByte = (weakMagnitude.coerceIn(0.0f, 1.0f) * 255.0f).roundToInt().toByte()
            return byteArrayOf(0x00, 0x08, 0x00, strongByte, weakByte, 0x00, 0x00, 0x00)
        }
    }

    private val appContext = context.applicationContext
    private val usbManager = appContext.getSystemService(Context.USB_SERVICE) as? UsbManager

    fun findSupportedDongles(): List<UsbDevice> {
        val manager = usbManager ?: return emptyList()
        return manager.deviceList.values.filter { it.vendorId in SUPPORTED_USB_VENDORS }
    }

    fun requestPermissionIfNeeded(device: UsbDevice): Boolean {
        val manager = usbManager ?: return false
        if (manager.hasPermission(device)) return true
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_MUTABLE
        } else {
            0
        }
        val pi = PendingIntent.getBroadcast(appContext, device.deviceId, Intent(ACTION_USB_PERMISSION), flags)
        runCatching { manager.requestPermission(device, pi) }
        return false
    }

    override fun rumble(
        slot: Int,
        deviceId: Int,
        strongMagnitude: Float,
        weakMagnitude: Float,
        profile: ControllerProfile,
    ) {
        val manager = usbManager ?: return
        val dongle = findSupportedDongles().firstOrNull { manager.hasPermission(it) } ?: return
        val strong = ((if (profile.rumbleSwap) weakMagnitude else strongMagnitude) * profile.rumbleGain)
            .coerceIn(0.0f, 1.0f)
        val weak = ((if (profile.rumbleSwap) strongMagnitude else weakMagnitude) * profile.rumbleGain)
            .coerceIn(0.0f, 1.0f)
        val report = buildXInputRumbleReport(strong, weak)

        runCatching {
            val outPair = findInterruptOutEndpoint(dongle) ?: return
            val (iface, endpoint) = outPair
            val conn = manager.openDevice(dongle) ?: return
            try {
                if (conn.claimInterface(iface, true)) {
                    conn.bulkTransfer(endpoint, report, report.size, TRANSFER_TIMEOUT_MS)
                    conn.releaseInterface(iface)
                }
            } finally {
                conn.close()
            }
        }
    }

    override fun stopAll() {
        val zeroProfile = ControllerProfile()
        rumble(0, 0, 0.0f, 0.0f, zeroProfile)
    }

    private fun findInterruptOutEndpoint(device: UsbDevice): Pair<android.hardware.usb.UsbInterface, UsbEndpoint>? {
        for (i in 0 until device.interfaceCount) {
            val iface = device.getInterface(i)
            for (e in 0 until iface.endpointCount) {
                val ep = iface.getEndpoint(e)
                if (ep.type == UsbConstants.USB_ENDPOINT_XFER_INT &&
                    ep.direction == UsbConstants.USB_DIR_OUT
                ) {
                    return iface to ep
                }
            }
        }
        return null
    }
}

class CompositeRumbleSink(
    private val sinks: List<RumbleSink>,
) : RumbleSink {
    override fun rumble(
        slot: Int,
        deviceId: Int,
        strongMagnitude: Float,
        weakMagnitude: Float,
        profile: ControllerProfile,
    ) {
        for (sink in sinks) {
            sink.rumble(slot, deviceId, strongMagnitude, weakMagnitude, profile)
        }
    }

    override fun stopAll() {
        for (sink in sinks) {
            sink.stopAll()
        }
    }
}
