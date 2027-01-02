package com.cynthia.uitv.hub

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.cynthia.core.webrtc.HardwareVideoSurfaceProvider
import com.cynthia.uitv.media.CynthiaCoverImageLoader
import com.cynthia.uitv.overlay.PcToolboxOverlay
import com.cynthia.uitv.overlay.QuickSettingsDrawerOverlay
import com.cynthia.uitv.overlay.RadialMenuOverlay
import com.cynthia.uitv.overlay.TelemetryHudOverlay
import com.cynthia.uitv.settings.CynthiaSettingsScreen
import com.cynthia.uitv.state.LaunchingStreamState
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.state.TvScreen
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.theme.CynthiaEmblemIcon
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.OneUiCynthiaTvTheme
import com.cynthia.uitv.video.HardwareVideoSurfaceHost

/**
 * Root Jetpack Compose for TV shell (`:ui-tv`).
 *
 * Strictly decoupled from `:core-client` transport internals — consumes immutable
 * [CynthiaTvUiState] and emits intents via [CynthiaTvCallbacks].
 *
 * Memory & 60fps guardrails for 2 GB 32-bit Shield Cylinder:
 * - Evicts Coil 3 poster memory cache immediately whenever active streaming begins.
 * - Completely unmounts all overlays via `if (overlayOpen)` during active gameplay.
 */
@Composable
fun CynthiaTvAppShell(
    state: CynthiaTvUiState = CynthiaTvUiState(),
    callbacks: CynthiaTvCallbacks = CynthiaTvCallbacks(),
    surfaceProvider: HardwareVideoSurfaceProvider? = null,
    coverLoader: CynthiaCoverImageLoader? = null,
    hudOverlayContent: (@Composable () -> Unit)? = null,
) {
    LaunchedEffect(state.isStreaming) {
        if (state.isStreaming) {
            coverLoader?.evictMemoryCacheForStreaming()
        }
    }

    OneUiCynthiaTvTheme {
        when (state.screen) {
            TvScreen.HUB -> CynthiaHubScreen(
                state = state,
                callbacks = callbacks,
                coverLoader = coverLoader,
            )

            TvScreen.SETTINGS -> CynthiaSettingsScreen(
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
                    val launching = state.launchingStream
                    if (launching != null) {
                        LaunchingStreamOverlay(
                            launching = launching,
                            onCancel = callbacks.onCancelLaunching,
                        )
                    }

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

@Composable
private fun LaunchingStreamOverlay(
    launching: LaunchingStreamState,
    onCancel: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.92f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(500.dp)
                .clip(RoundedCornerShape(26.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            CynthiaEmblemIcon(size = 54.dp)
            Text(
                text = "STARTING STREAM",
                fontSize = 12.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
                letterSpacing = 2.sp,
                color = CynthiaPalette.Periwinkle,
            )
            Text(
                text = launching.appTitle,
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.Bold,
                color = CynthiaPalette.TextPrimary,
            )
            Text(
                text = launching.statusText,
                style = MaterialTheme.typography.bodyMedium,
                color = CynthiaPalette.TextSecondary,
            )
            OneUiPillActionButton(
                label = "Cancel",
                icon = CynthiaIcon.CLOSE,
                onClick = onCancel,
            )
        }
    }
}
