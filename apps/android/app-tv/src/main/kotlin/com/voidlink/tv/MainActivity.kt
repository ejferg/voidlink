package com.voidlink.tv

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.voidlink.core.webrtc.HardwareVideoSurfaceProvider
import com.voidlink.uitv.hub.VoidLinkTvAppShell

class MainActivity : ComponentActivity() {
    private val surfaceProvider = HardwareVideoSurfaceProvider()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContent {
            VoidLinkTvAppShell(surfaceProvider = surfaceProvider)
        }
    }

    override fun onDestroy() {
        surfaceProvider.detachSurface()
        super.onDestroy()
    }
}
