package com.voidlink.uitv.overlay

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.voidlink.core.model.StreamProfilePreset
import com.voidlink.core.model.VideoPacingMode
import com.voidlink.uitv.hub.OneUiPillActionButton
import com.voidlink.uitv.state.BitrateStepCatalog
import com.voidlink.uitv.state.StreamOverlay
import com.voidlink.uitv.state.VoidLinkTvCallbacks
import com.voidlink.uitv.state.VoidLinkTvUiState
import com.voidlink.uitv.theme.VoidLinkIcon
import com.voidlink.uitv.theme.VoidLinkPalette

/**
 * Compact Left Quick Settings Drawer (5 Live Essentials + 1-click Instant IDR).
 * Completely unmounted when `activeOverlay != StreamOverlay.QUICK_DRAWER`.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun QuickSettingsDrawerOverlay(
    state: VoidLinkTvUiState,
    callbacks: VoidLinkTvCallbacks,
) {
    val preset = StreamProfilePreset.forType(state.preferences.profileType)
    val steps = BitrateStepCatalog.stepsFor(state.preferences.profileType)
    val initialBitrate = state.preferences.customBitrateKbps ?: preset.defaultBitrateKbps
    val initialPacing = state.preferences.customPacingMode ?: preset.pacingMode

    var draftBitrate by remember(initialBitrate) { mutableIntStateOf(initialBitrate) }
    var draftPacing by remember(initialPacing) { mutableStateOf(initialPacing) }
    val needsReconnect = draftBitrate != initialBitrate || draftPacing != initialPacing

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.56f)),
        contentAlignment = Alignment.CenterStart,
    ) {
        Column(
            modifier = Modifier
                .width(420.dp)
                .fillMaxHeight()
                .background(VoidLinkPalette.BgCanvas.copy(alpha = 0.96f))
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("Quick Settings", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = VoidLinkPalette.TextPrimary)
                    Text("${state.activeAppTitle.ifBlank { "Stream" }} • ${state.activeStreamRouteLabel}", fontSize = 12.sp, color = VoidLinkPalette.TextSecondary)
                }
                OneUiPillActionButton(
                    label = "IDR",
                    icon = VoidLinkIcon.ZAP,
                    primary = true,
                    onClick = callbacks.onRequestInstantIdr,
                )
            }

            // 1. Telemetry HUD
            QuickToggleCard(
                label = "Telemetry HUD",
                sub = "1 Hz hardware & Tailscale WAN overlay",
                enabled = state.telemetryHudEnabled,
                onToggle = callbacks.onToggleTelemetryHud,
            )

            // 2. Bitrate Stepper
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(VoidLinkPalette.Surface)
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Bitrate", fontWeight = FontWeight.SemiBold, color = VoidLinkPalette.TextPrimary)
                    Text("${draftBitrate / 1000} Mbps", fontWeight = FontWeight.Bold, color = VoidLinkPalette.Accent)
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    QuickSmallBtn("-") {
                        val idx = steps.indexOfFirst { it >= draftBitrate }.takeIf { it >= 0 } ?: 0
                        draftBitrate = steps[(idx - 1).coerceAtLeast(0)]
                    }
                    QuickSmallBtn("+") {
                        val idx = steps.indexOfLast { it <= draftBitrate }.takeIf { it >= 0 } ?: 0
                        draftBitrate = steps[(idx + 1).coerceAtMost(steps.lastIndex)]
                    }
                }
            }

            // 3. Video Pacing Pill
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(VoidLinkPalette.Surface)
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Video Pacing", fontWeight = FontWeight.SemiBold, color = VoidLinkPalette.TextPrimary)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((mode, label) in listOf(
                        VideoPacingMode.LATENCY to "Latency",
                        VideoPacingMode.BALANCED to "Balanced",
                        VideoPacingMode.SMOOTHNESS to "Smooth",
                    )) {
                        QuickSmallBtn(label, active = draftPacing == mode) { draftPacing = mode }
                    }
                }
            }

            // 4. Audio Mute
            QuickToggleCard(
                label = "Audio Mute",
                sub = "Mute local TV stream audio",
                enabled = state.audioMuted,
                onToggle = callbacks.onToggleAudioMute,
            )

            // 5. Controller Profile Readout
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(VoidLinkPalette.Surface)
                    .padding(14.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("Controller Profile", fontWeight = FontWeight.SemiBold, color = VoidLinkPalette.TextPrimary)
                    Text(state.connectedControllerLabel, fontSize = 12.sp, color = VoidLinkPalette.TextSecondary)
                }
            }

            Spacer(modifier = Modifier.weight(1f))

            if (needsReconnect) {
                OneUiPillActionButton(
                    label = "Apply & Reconnect",
                    icon = VoidLinkIcon.REFRESH,
                    primary = true,
                    onClick = {
                        callbacks.onApplyReconnect(draftBitrate, draftPacing)
                        callbacks.onSelectOverlay(StreamOverlay.NONE)
                    },
                )
            }
            OneUiPillActionButton(
                label = "Resume Stream",
                icon = VoidLinkIcon.ARROW_LEFT,
                onClick = { callbacks.onSelectOverlay(StreamOverlay.NONE) },
            )
        }
    }
}

@Composable
private fun QuickToggleCard(
    label: String,
    sub: String,
    enabled: Boolean,
    onToggle: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(VoidLinkPalette.Surface)
            .padding(14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(label, fontWeight = FontWeight.SemiBold, color = VoidLinkPalette.TextPrimary)
            Text(sub, fontSize = 12.sp, color = VoidLinkPalette.TextSecondary)
        }
        QuickSmallBtn(if (enabled) "ON" else "OFF", active = enabled, onClick = onToggle)
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun QuickSmallBtn(
    label: String,
    active: Boolean = false,
    onClick: () -> Unit,
) {
    Button(
        onClick = onClick,
        shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
        colors = ButtonDefaults.colors(
            containerColor = if (active) VoidLinkPalette.Accent else VoidLinkPalette.BgCanvas,
            focusedContainerColor = VoidLinkPalette.Accent,
            contentColor = VoidLinkPalette.TextPrimary,
            focusedContentColor = Color.White,
        ),
        border = ButtonDefaults.border(focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing))),
    ) {
        Text(label, fontWeight = FontWeight.SemiBold)
    }
}
