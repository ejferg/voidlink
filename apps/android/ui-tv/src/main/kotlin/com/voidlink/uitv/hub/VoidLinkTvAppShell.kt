package com.voidlink.uitv.hub

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import com.voidlink.core.webrtc.HardwareVideoSurfaceProvider
import com.voidlink.uitv.media.VoidLinkCoverImageLoader
import com.voidlink.uitv.overlay.PcToolboxOverlay
import com.voidlink.uitv.overlay.QuickSettingsDrawerOverlay
import com.voidlink.uitv.overlay.RadialMenuOverlay
import com.voidlink.uitv.overlay.TelemetryHudOverlay
import com.voidlink.uitv.settings.VoidLinkSettingsScreen
import com.voidlink.uitv.state.StreamOverlay
import com.voidlink.uitv.state.TvScreen
import com.voidlink.uitv.state.VoidLinkTvCallbacks
import com.voidlink.uitv.state.VoidLinkTvUiState
import com.voidlink.uitv.theme.OneUiVoidLinkTvTheme
import com.voidlink.uitv.video.HardwareVideoSurfaceHost

/**
 * Root Jetpack Compose for TV shell (`:ui-tv`).
 *
 * Strictly decoupled from `:core-client` transport internals — consumes immutable
 * [VoidLinkTvUiState] and emits intents via [VoidLinkTvCallbacks].
 *
 * Memory & 60fps guardrails for 2 GB 32-bit Shield Cylinder:
 * - Evicts Coil 3 poster memory cache immediately whenever active streaming begins.
 * - Completely unmounts all overlays via `if (overlayOpen)` during active gameplay.
 */
@Composable
fun VoidLinkTvAppShell(
    state: VoidLinkTvUiState = VoidLinkTvUiState(),
    callbacks: VoidLinkTvCallbacks = VoidLinkTvCallbacks(),
    surfaceProvider: HardwareVideoSurfaceProvider? = null,
    coverLoader: VoidLinkCoverImageLoader? = null,
    hudOverlayContent: (@Composable () -> Unit)? = null,
) {
    LaunchedEffect(state.isStreaming) {
        if (state.isStreaming) {
            coverLoader?.evictMemoryCacheForStreaming()
        }
    }

    OneUiVoidLinkTvTheme {
        when (state.screen) {
            TvScreen.HUB -> VoidLinkHubScreen(
                state = state,
                callbacks = callbacks,
                coverLoader = coverLoader,
            )

            TvScreen.SETTINGS -> VoidLinkSettingsScreen(
                state = state,
                callbacks = callbacks,
            )

            TvScreen.STREAMING -> {
                Box(modifier = Modifier.fillMaxSize()) {
                    if (surfaceProvider != null) {
                        HardwareVideoSurfaceHost(surfaceProvider = surfaceProvider)
                    }

                    if (state.telemetryHudEnabled) {
                        if (hudOverlayContent != null) {
                            hudOverlayContent()
                        } else {
                            TelemetryHudOverlay(snapshot = state.telemetry)
                        }
                    }

                    // Strict unmount guard: zero overlay Composables remain mounted during gameplay.
                    val overlayOpen = state.activeOverlay != StreamOverlay.NONE
                    if (overlayOpen) {
                        when (state.activeOverlay) {
                            StreamOverlay.RADIAL_MENU -> RadialMenuOverlay(state, callbacks)
                            StreamOverlay.QUICK_DRAWER -> QuickSettingsDrawerOverlay(state, callbacks)
                            StreamOverlay.PC_TOOLBOX -> PcToolboxOverlay(state, callbacks)
                            StreamOverlay.NONE -> Unit
                        }
                    }
                }
            }
        }
    }
}
