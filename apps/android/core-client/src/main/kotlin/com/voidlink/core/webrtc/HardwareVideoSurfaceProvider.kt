package com.voidlink.core.webrtc

import android.view.Surface
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicReference

/**
 * UI-agnostic bridge between an Android hardware overlay `SurfaceView.holder.surface`
 * (owned by `:ui-tv` or future `:ui-mobile`) and [ZeroCopySurfaceVideoDecoder] inside
 * `:core-client`.
 *
 * Keeps `:core-client` completely free of Compose/View dependencies while guaranteeing
 * synchronous surface-destroyed teardown so `MediaCodec` never writes to an abandoned
 * `BufferQueue`.
 */
class HardwareVideoSurfaceProvider {
    interface Listener {
        fun onSurfaceAvailable(surface: Surface, width: Int, height: Int)
        fun onSurfaceDestroyed()
    }

    data class SurfaceState(
        val surface: Surface,
        val width: Int,
        val height: Int,
    )

    private val current = AtomicReference<SurfaceState?>(null)
    private val listeners = CopyOnWriteArrayList<Listener>()

    fun currentSurface(): Surface? = current.get()?.surface?.takeIf { it.isValid }

    fun currentState(): SurfaceState? = current.get()?.takeIf { it.surface.isValid }

    fun addListener(listener: Listener) {
        listeners.addIfAbsent(listener)
        currentState()?.let { state ->
            listener.onSurfaceAvailable(state.surface, state.width, state.height)
        }
    }

    fun removeListener(listener: Listener) {
        listeners.remove(listener)
    }

    fun attachSurface(surface: Surface, width: Int, height: Int) {
        val state = SurfaceState(surface, width, height)
        current.set(state)
        for (listener in listeners) {
            listener.onSurfaceAvailable(surface, width, height)
        }
    }

    /**
     * MUST be called synchronously from `SurfaceHolder.Callback.surfaceDestroyed` so active
     * `MediaCodec` instances release the output surface before `SurfaceFlinger` reclaims it.
     */
    fun detachSurface() {
        current.set(null)
        for (listener in listeners) {
            listener.onSurfaceDestroyed()
        }
    }
}
