package com.voidlink.uitv.video

import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.voidlink.core.webrtc.HardwareVideoSurfaceProvider

/**
 * Hardware overlay `SurfaceView` host for zero-copy 10-bit HEVC HDR10 decoding.
 *
 * Intentionally uses a raw [SurfaceView] (NEVER `TextureView` or WebRTC `SurfaceViewRenderer` /
 * `EglRenderer`) so `MediaCodec` delivers 10-bit BT.2020 PQ frames directly to `SurfaceFlinger`
 * and HDMI without 8-bit GPU shader blits.
 */
@Composable
fun HardwareVideoSurfaceHost(
    surfaceProvider: HardwareVideoSurfaceProvider,
    modifier: Modifier = Modifier.fillMaxSize(),
) {
    val callback = remember(surfaceProvider) {
        object : SurfaceHolder.Callback {
            override fun surfaceCreated(holder: SurfaceHolder) {
                val frame = holder.surfaceFrame
                surfaceProvider.attachSurface(
                    surface = holder.surface,
                    width = frame.width(),
                    height = frame.height(),
                )
            }

            override fun surfaceChanged(
                holder: SurfaceHolder,
                format: Int,
                width: Int,
                height: Int,
            ) {
                surfaceProvider.attachSurface(
                    surface = holder.surface,
                    width = width,
                    height = height,
                )
            }

            override fun surfaceDestroyed(holder: SurfaceHolder) {
                // Synchronous teardown guarantees MediaCodec stops before SurfaceFlinger reclaims the surface.
                surfaceProvider.detachSurface()
            }
        }
    }

    DisposableEffect(surfaceProvider) {
        onDispose {
            surfaceProvider.detachSurface()
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { context ->
            SurfaceView(context).apply {
                keepScreenOn = true
                setZOrderMediaOverlay(false)
                holder.addCallback(callback)
            }
        },
        onRelease = { view ->
            view.holder.removeCallback(callback)
            surfaceProvider.detachSurface()
        },
    )
}
