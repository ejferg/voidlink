package com.voidlink.tv

import android.os.Bundle
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.voidlink.core.input.AndroidInputDeviceRumbleSink
import com.voidlink.core.input.CompositeRumbleSink
import com.voidlink.core.input.NativeGamepadInputEngine
import com.voidlink.core.input.UsbHidRumbleBridge
import com.voidlink.core.webrtc.HardwareVideoSurfaceProvider
import com.voidlink.core.webrtc.SessionLifecycleState
import com.voidlink.core.webrtc.WebRtcSessionEngine
import com.voidlink.uitv.hub.VoidLinkTvAppShell

class MainActivity : ComponentActivity() {
    private val surfaceProvider = HardwareVideoSurfaceProvider()
    private lateinit var sessionEngine: WebRtcSessionEngine
    private lateinit var inputEngine: NativeGamepadInputEngine

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        sessionEngine = WebRtcSessionEngine(
            context = applicationContext,
            surfaceProvider = surfaceProvider,
        )
        val rumbleSink = CompositeRumbleSink(
            listOf(
                AndroidInputDeviceRumbleSink(),
                UsbHidRumbleBridge(applicationContext),
            )
        )
        inputEngine = NativeGamepadInputEngine(
            sendJson = { sessionEngine.sendInputText(it) },
            sendBinary = { sessionEngine.sendInputBinary(it) },
            rumbleSink = rumbleSink,
        )
        sessionEngine.onDataChannelOpen = { inputEngine.reannounceAll() }
        sessionEngine.onDataChannelTextMessage = { inputEngine.handleHostFeedbackJson(it) }

        setContent {
            VoidLinkTvAppShell(surfaceProvider = surfaceProvider)
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (sessionEngine.state.value == SessionLifecycleState.STREAMING && inputEngine.onKeyEvent(event)) {
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        if (sessionEngine.state.value == SessionLifecycleState.STREAMING && inputEngine.onGenericMotionEvent(event)) {
            return true
        }
        return super.dispatchGenericMotionEvent(event)
    }

    override fun onDestroy() {
        inputEngine.disconnectAll()
        sessionEngine.dispose()
        surfaceProvider.detachSurface()
        super.onDestroy()
    }
}
