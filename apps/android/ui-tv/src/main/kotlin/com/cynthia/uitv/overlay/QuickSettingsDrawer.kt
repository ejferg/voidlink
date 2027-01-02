package com.cynthia.uitv.overlay

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.cynthia.core.input.StickMouseCurve
import com.cynthia.core.model.StreamProfilePreset
import com.cynthia.core.model.VideoPacingMode
import com.cynthia.uitv.hub.OneUiPillActionButton
import com.cynthia.uitv.state.BitrateStepCatalog
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaPalette

/**
 * Compact Left Quick Settings Drawer (5 Live Essentials + 1-click Instant IDR + inline Controller Profile editor).
 * Completely unmounted when `activeOverlay != StreamOverlay.QUICK_DRAWER`.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun QuickSettingsDrawerOverlay(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    val preset = StreamProfilePreset.forType(state.preferences.profileType)
    val steps = BitrateStepCatalog.stepsFor(state.preferences.profileType)
    val initialBitrate = state.preferences.customBitrateKbps ?: preset.defaultBitrateKbps
    val initialPacing = state.preferences.customPacingMode ?: preset.pacingMode

    var draftBitrate by remember(initialBitrate) { mutableIntStateOf(initialBitrate) }
    var draftPacing by remember(initialPacing) { mutableStateOf(initialPacing) }
    var editingControllerProfile by remember { mutableStateOf(false) }
    val needsReconnect = draftBitrate != initialBitrate || draftPacing != initialPacing

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.56f))
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    if (editingControllerProfile) {
                        editingControllerProfile = false
                    } else {
                        callbacks.onSelectOverlay(StreamOverlay.NONE)
                    }
                    true
                } else {
                    false
                }
            },
        contentAlignment = Alignment.CenterStart,
    ) {
        Column(
            modifier = Modifier
                .width(440.dp)
                .fillMaxHeight()
                .background(CynthiaPalette.BgCanvas.copy(alpha = 0.96f))
                .border(1.dp, CynthiaPalette.KeylineBorder)
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (editingControllerProfile) {
                QuickControllerProfileEditor(
                    state = state,
                    callbacks = callbacks,
                    onBack = { editingControllerProfile = false },
                )
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "Quick Settings",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = CynthiaPalette.TextPrimary,
                        )
                        Text(
                            text = "${state.activeAppTitle.ifBlank { "Stream" }} • ${state.activeStreamRouteLabel}",
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    OneUiPillActionButton(
                        label = "IDR",
                        icon = CynthiaIcon.ZAP,
                        primary = true,
                        onClick = callbacks.onRequestInstantIdr,
                    )
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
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
                            .background(CynthiaPalette.Surface)
                            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("Bitrate", fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
                            Text("${draftBitrate / 1000} Mbps", fontWeight = FontWeight.Bold, color = CynthiaPalette.Periwinkle)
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
                            .background(CynthiaPalette.Surface)
                            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
                            .padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text("Video Pacing", fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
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

                    // 5. Controller Profile Readout + Focusable [Edit] Pill
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(CynthiaPalette.Surface)
                            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Controller Profile",
                                fontWeight = FontWeight.SemiBold,
                                color = CynthiaPalette.TextPrimary,
                            )
                            Text(
                                text = "${state.resolvedControllerProfileLabel} • DZ ${state.stickDeadzonePct}%",
                                fontSize = 12.sp,
                                color = CynthiaPalette.TextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        QuickSmallBtn(
                            label = "Edit",
                            active = false,
                            onClick = { editingControllerProfile = true },
                        )
                    }
                }

                if (needsReconnect) {
                    OneUiPillActionButton(
                        label = "Apply & Reconnect",
                        icon = CynthiaIcon.REFRESH,
                        primary = true,
                        onClick = {
                            callbacks.onApplyReconnect(draftBitrate, draftPacing)
                            callbacks.onSelectOverlay(StreamOverlay.NONE)
                        },
                    )
                }
                OneUiPillActionButton(
                    label = "Resume Stream",
                    icon = CynthiaIcon.ARROW_LEFT,
                    onClick = { callbacks.onSelectOverlay(StreamOverlay.NONE) },
                )
            }
        }
    }
}

@Composable
private fun ColumnScope.QuickControllerProfileEditor(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
    onBack: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "Controller Profile",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = CynthiaPalette.TextPrimary,
            )
            Text(
                text = state.resolvedControllerProfileLabel,
                fontSize = 12.sp,
                color = CynthiaPalette.Periwinkle,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        OneUiPillActionButton(
            label = "Back",
            icon = CynthiaIcon.ARROW_LEFT,
            onClick = onBack,
        )
    }

    // Inner Analog Deadzone
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Stick Deadzone", fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
                Text("Live inner analog deadzone", fontSize = 12.sp, color = CynthiaPalette.TextSecondary)
            }
            Text("${state.stickDeadzonePct}%", fontWeight = FontWeight.Bold, color = CynthiaPalette.Periwinkle)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            QuickSmallBtn("-") {
                callbacks.onUpdateDeadzonePct((state.stickDeadzonePct - 1).coerceAtLeast(0))
            }
            QuickSmallBtn("+") {
                callbacks.onUpdateDeadzonePct((state.stickDeadzonePct + 1).coerceAtMost(25))
            }
        }
    }

    // Stick Mouse Speed
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Stick Mouse Speed", fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
                Text("Cursor velocity in Stick Mouse mode", fontSize = 12.sp, color = CynthiaPalette.TextSecondary)
            }
            Text("${state.stickMouseSpeedLevel}", fontWeight = FontWeight.Bold, color = CynthiaPalette.Periwinkle)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            QuickSmallBtn("-") {
                callbacks.onUpdateStickMouseSpeed((state.stickMouseSpeedLevel - 1).coerceAtLeast(5))
            }
            QuickSmallBtn("+") {
                callbacks.onUpdateStickMouseSpeed((state.stickMouseSpeedLevel + 1).coerceAtMost(30))
            }
        }
    }

    // Stick Mouse Curve
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("Stick Mouse Curve", fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((curve, label) in listOf(
                StickMouseCurve.LINEAR to "Linear",
                StickMouseCurve.BALANCED to "Balanced",
                StickMouseCurve.PRECISION to "Precision",
            )) {
                QuickSmallBtn(label, active = state.stickMouseCurve == curve) {
                    callbacks.onUpdateStickMouseCurve(curve)
                }
            }
        }
    }

    Spacer(modifier = Modifier.weight(1f))

    OneUiPillActionButton(
        label = "Done",
        icon = CynthiaIcon.CHECK,
        primary = true,
        onClick = onBack,
    )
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
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
            .padding(14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(label, fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
            Text(sub, fontSize = 12.sp, color = CynthiaPalette.TextSecondary)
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
            containerColor = if (active) CynthiaPalette.Accent else CynthiaPalette.BgSurfaceDeep,
            focusedContainerColor = CynthiaPalette.AccentHover,
            contentColor = CynthiaPalette.TextPrimary,
            focusedContentColor = Color.White,
        ),
        border = ButtonDefaults.border(
            border = Border(
                BorderStroke(
                    width = if (active) 1.5.dp else 1.dp,
                    color = if (active) CynthiaPalette.AccentHover else CynthiaPalette.BorderSubtle,
                )
            ),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        glow = ButtonDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
    ) {
        Text(label, fontFamily = CynthiaFonts.Body, fontWeight = FontWeight.SemiBold)
    }
}
