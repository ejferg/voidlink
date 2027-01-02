package com.cynthia.uitv.hub

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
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
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.LaunchingStreamState
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.state.TvScreen
import com.cynthia.uitv.theme.CynthiaEmblemIcon
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.OneUiCynthiaTvTheme
import com.cynthia.uitv.theme.cynthiaAmbientCanvas
import com.cynthia.uitv.video.HardwareVideoSurfaceHost

/**
 * Root Jetpack Compose for TV shell (`:ui-tv`).
 *
 * Strictly decoupled from `:core-client` transport internals — consumes immutable
 * [CynthiaTvUiState] and emits intents via [CynthiaTvCallbacks].
 *
 * Memory & 60fps guardrails for 2 GB 32-bit Shield Cylinder:
 * - Evicts Coil 3 poster memory cache immediately whenever active streaming begins.
 * - Completely unmounts all overlays & ambient gradients via `if (...)` during active gameplay.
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

                    // Strict unmount guard: connecting screen & ambient gradient unmount completely once video renders.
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

/**
 * Connecting / `STARTING STREAM` overlay:
 * - Exact zero-bitmap GPU ambient canvas gradient (`14% 8%`, `#181F42 -> #0D1021` at `60%`),
 *   completely unmounted as soon as active video frames render on `SurfaceView`.
 * - Centered status card styled with `#131830` (`--cynthia-surface-1`) and `1.dp`
 *   `rgba(169, 184, 255, 0.14)` (`--cynthia-border-subtle`) border.
 * - Official Crescent-Play emblem and auto-focused `✕ Cancel` with `(A) Select • (B) Cancel`.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun LaunchingStreamOverlay(
    launching: LaunchingStreamState,
    onCancel: () -> Unit,
) {
    val cancelRequester = remember { FocusRequester() }
    val hints = remember {
        listOf(
            ContextualActionHint("A", "Select"),
            ContextualActionHint("B", "Cancel"),
        )
    }

    LaunchedEffect(Unit) {
        runCatching { cancelRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .cynthiaAmbientCanvas()
            .consumeModalBackdropPointer()
            .focusGroup()
            .focusProperties { exit = { FocusRequester.Cancel } }
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    onCancel()
                    true
                } else {
                    false
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(500.dp)
                .clip(RoundedCornerShape(26.dp))
                .background(CynthiaPalette.Surface)
                .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(26.dp))
                .padding(horizontal = 32.dp, vertical = 30.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            CynthiaEmblemIcon(size = 54.dp)
            Text(
                text = "STARTING STREAM",
                fontSize = 12.sp,
                fontFamily = CynthiaFonts.Accent,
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
            Spacer(modifier = Modifier.height(6.dp))
            OneUiPillActionButton(
                label = "Cancel",
                icon = CynthiaIcon.CLOSE,
                modifier = Modifier.focusRequester(cancelRequester),
                onClick = onCancel,
            )
        }

        ContextualActionPillBar(
            hints = hints,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 36.dp, bottom = 20.dp),
        )
    }
}
