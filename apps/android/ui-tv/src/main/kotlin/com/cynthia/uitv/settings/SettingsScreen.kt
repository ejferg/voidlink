package com.cynthia.uitv.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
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
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.cynthia.core.input.StickMouseCurve
import com.cynthia.core.model.StreamProfilePreset
import com.cynthia.core.model.StreamProfileType
import com.cynthia.core.model.VideoCodec
import com.cynthia.core.model.VideoPacingMode
import com.cynthia.uitv.hub.ContextualActionPillBar
import com.cynthia.uitv.hub.ContextualHintResolver
import com.cynthia.uitv.hub.OneUiPillActionButton
import com.cynthia.uitv.state.BitrateStepCatalog
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.SettingsCategory
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaMonochromeIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.cynthiaAmbientCanvas

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun CynthiaSettingsScreen(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    val hints = remember(state.screen) { ContextualHintResolver.resolve(state) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .cynthiaAmbientCanvas()
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    callbacks.onCloseSettings()
                    true
                } else {
                    false
                }
            },
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(start = 48.dp, end = 48.dp, top = 32.dp, bottom = 68.dp),
        ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                OneUiPillActionButton(
                    label = "Hosts",
                    icon = CynthiaIcon.ARROW_LEFT,
                    onClick = callbacks.onCloseSettings,
                )
                Text(
                    text = "Settings",
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    color = CynthiaPalette.TextPrimary,
                )
            }
        }

        Spacer(modifier = Modifier.height(22.dp))

        // 2-Zone One UI TV Settings Layout
        Row(
            modifier = Modifier.fillMaxSize(),
            horizontalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            // Left Category Rail
            Column(
                modifier = Modifier
                    .width(220.dp)
                    .fillMaxHeight()
                    .padding(vertical = 4.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                for (category in SettingsCategory.entries) {
                    val selected = category == state.settingsCategory
                    Button(
                        onClick = { callbacks.onSelectSettingsCategory(category) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = ButtonDefaults.shape(RoundedCornerShape(14.dp)),
                        colors = ButtonDefaults.colors(
                            containerColor = if (selected) CynthiaPalette.Accent else CynthiaPalette.Surface,
                            focusedContainerColor = CynthiaPalette.AccentHover,
                            contentColor = CynthiaPalette.TextPrimary,
                            focusedContentColor = CynthiaPalette.TextPrimary,
                        ),
                        border = ButtonDefaults.border(
                            border = Border(
                                BorderStroke(
                                    width = if (selected) 1.5.dp else 1.dp,
                                    color = if (selected) CynthiaPalette.AccentHover else CynthiaPalette.BorderSubtle,
                                )
                            ),
                            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
                        ),
                        glow = ButtonDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
                        scale = ButtonDefaults.scale(focusedScale = 1.03f),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            CynthiaMonochromeIcon(category.icon, size = 20.dp, tint = CynthiaPalette.TextPrimary)
                            Text(
                                text = category.label,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }

            // Right Panel (with vertical padding so scaled focus borders never clip)
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 4.dp, vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                when (state.settingsCategory) {
                    SettingsCategory.VIDEO -> VideoSettingsPanel(state, callbacks)
                    SettingsCategory.CONTROLLER -> ControllerSettingsPanel(state, callbacks)
                    SettingsCategory.AUDIO -> AudioSettingsPanel(state, callbacks)
                    SettingsCategory.CONNECTION -> ConnectionSettingsPanel(state, callbacks)
                    SettingsCategory.ABOUT -> AboutSettingsPanel()
                }
            }
        }
    }

        ContextualActionPillBar(
            hints = hints,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 36.dp, bottom = 20.dp),
        )
    }
}

@Composable
private fun VideoSettingsPanel(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    val prefs = state.preferences
    val preset = StreamProfilePreset.forType(prefs.profileType)
    val bitrateSteps = BitrateStepCatalog.stepsFor(prefs.profileType)
    val currentBitrate = prefs.customBitrateKbps ?: preset.defaultBitrateKbps

    SettingSegmentRow(
        title = "Network Profile",
        subtitle = "Local GigE (80–150 Mbps, 1500 MTU) vs Remote Tailscale WAN (25–55 Mbps, 1280 MTU)",
        options = listOf(
            StreamProfileType.LOCAL_GIGE to "Local GigE",
            StreamProfileType.REMOTE_TAILSCALE_WAN to "Tailscale WAN",
        ),
        selected = prefs.profileType,
        onSelect = { nextType ->
            val nextPreset = StreamProfilePreset.forType(nextType)
            callbacks.onUpdatePreferences(
                prefs.copy(
                    profileType = nextType,
                    autoSelectProfile = false,
                    customBitrateKbps = nextPreset.defaultBitrateKbps,
                    customPacingMode = nextPreset.pacingMode,
                    customMtuBytes = nextPreset.mtuBytes,
                )
            )
        },
    )

    SettingSegmentRow(
        title = "Resolution",
        subtitle = "Target host capture & stream dimensions",
        options = listOf(
            (1920 to 1080) to "1080p",
            (2560 to 1440) to "1440p",
            (3840 to 2160) to "4K",
        ),
        selected = prefs.width to prefs.height,
        onSelect = { (w, h) ->
            callbacks.onUpdatePreferences(prefs.copy(width = w, height = h))
        },
    )

    SettingSegmentRow(
        title = "Frame Rate (FPS)",
        subtitle = "Target stream refresh rate saved per host",
        options = listOf(
            30 to "30",
            60 to "60",
            120 to "120",
        ),
        selected = prefs.fps,
        onSelect = { fps ->
            callbacks.onUpdatePreferences(prefs.copy(fps = fps))
        },
    )

    SettingSegmentRow(
        title = "Codec",
        subtitle = "Zero-copy MediaCodec SurfaceView hardware decoder",
        options = listOf(
            VideoCodec.HEVC to "HEVC",
            VideoCodec.H264 to "H.264",
            VideoCodec.AV1 to "AV1",
        ),
        selected = prefs.codec,
        onSelect = { codec -> callbacks.onUpdatePreferences(prefs.copy(codec = codec)) },
    )

    SettingSegmentRow(
        title = "HDR10 (BT.2020 PQ)",
        subtitle = "10-bit HEVC Main10 zero-copy passthrough to HDMI",
        options = listOf(true to "ON", false to "OFF"),
        selected = prefs.hdr,
        onSelect = { hdr -> callbacks.onUpdatePreferences(prefs.copy(hdr = hdr)) },
    )

    SettingSegmentRow(
        title = "Video Pacing",
        subtitle = "Low-latency vs balanced WAN jitter absorption",
        options = listOf(
            VideoPacingMode.LATENCY to "Latency",
            VideoPacingMode.BALANCED to "Balanced",
            VideoPacingMode.SMOOTHNESS to "Smooth",
        ),
        selected = prefs.customPacingMode ?: preset.pacingMode,
        onSelect = { mode -> callbacks.onUpdatePreferences(prefs.copy(customPacingMode = mode)) },
    )

    SettingStepperRow(
        title = "Bitrate",
        subtitle = "Step through profile-safe bitrates (${preset.minBitrateKbps / 1000}–${preset.maxBitrateKbps / 1000} Mbps)",
        valueLabel = "${currentBitrate / 1000} Mbps",
        onDecrement = {
            val idx = bitrateSteps.indexOfFirst { it >= currentBitrate }.takeIf { it >= 0 } ?: 0
            val next = bitrateSteps[(idx - 1).coerceAtLeast(0)]
            callbacks.onUpdatePreferences(prefs.copy(customBitrateKbps = next))
        },
        onIncrement = {
            val idx = bitrateSteps.indexOfLast { it <= currentBitrate }.takeIf { it >= 0 } ?: 0
            val next = bitrateSteps[(idx + 1).coerceAtMost(bitrateSteps.lastIndex)]
            callbacks.onUpdatePreferences(prefs.copy(customBitrateKbps = next))
        },
    )
}

@Composable
private fun ControllerSettingsPanel(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    SettingReadoutRow(
        title = "Active Controller Profile",
        subtitle = "Bluetooth & 2.4 GHz USB dongle (Razer Wolverine V3 Pro 8K / Xbox / PS)",
        value = state.resolvedControllerProfileLabel,
    )

    SettingStepperRow(
        title = "Stick Deadzone",
        subtitle = "Inner analog deadzone filter (5% default for Razer Wolverine V3 Pro)",
        valueLabel = "${state.stickDeadzonePct}%",
        onDecrement = { callbacks.onUpdateDeadzonePct((state.stickDeadzonePct - 1).coerceAtLeast(0)) },
        onIncrement = { callbacks.onUpdateDeadzonePct((state.stickDeadzonePct + 1).coerceAtMost(25)) },
    )

    SettingStepperRow(
        title = "Stick Mouse Speed",
        subtitle = "Cursor travel speed when Stick Mouse mode is active",
        valueLabel = "${state.stickMouseSpeedLevel}",
        onDecrement = { callbacks.onUpdateStickMouseSpeed((state.stickMouseSpeedLevel - 1).coerceAtLeast(5)) },
        onIncrement = { callbacks.onUpdateStickMouseSpeed((state.stickMouseSpeedLevel + 1).coerceAtMost(30)) },
    )

    SettingSegmentRow(
        title = "Stick Mouse Curve",
        subtitle = "Acceleration curve when Stick Mouse mode is active",
        options = listOf(
            StickMouseCurve.LINEAR to "Linear",
            StickMouseCurve.BALANCED to "Balanced",
            StickMouseCurve.PRECISION to "Precision",
        ),
        selected = state.stickMouseCurve,
        onSelect = callbacks.onUpdateStickMouseCurve,
    )
}

@Composable
private fun AudioSettingsPanel(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    val prefs = state.preferences
    SettingSegmentRow(
        title = "Audio Channels (eARC)",
        subtitle = "Multichannel Opus / PCM AudioTrack layout",
        options = listOf(2 to "Stereo", 6 to "5.1", 8 to "7.1"),
        selected = prefs.audioChannels,
        onSelect = { ch -> callbacks.onUpdatePreferences(prefs.copy(audioChannels = ch)) },
    )

    SettingSegmentRow(
        title = "Play Audio on PC",
        subtitle = "Keep audio playing on Windows host alongside TV",
        options = listOf(false to "OFF", true to "ON"),
        selected = prefs.playAudioOnPc,
        onSelect = { hostAudio -> callbacks.onUpdatePreferences(prefs.copy(playAudioOnPc = hostAudio)) },
    )
}

@Composable
private fun ConnectionSettingsPanel(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    val host = state.selectedHost
    SettingReadoutRow("Active Host", "Selected Vibepollo host", host?.profile?.name ?: "-")
    SettingReadoutRow("Direct Endpoint", "TOFU X.509 SHA-256 pinned HTTPS", host?.let { "https://${it.profile.hostAddress}:${it.profile.vibepolloPort}" } ?: "-")
    SettingReadoutRow("Route", "Direct LAN vs Tailscale WireGuard", host?.route?.badgeLabel ?: "-")
    SettingReadoutRow("VPN Transport", "Android ConnectivityManager TRANSPORT_VPN", state.vpnState.badgeLabel)
    if (host != null) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(CynthiaPalette.Surface)
                .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(16.dp))
                .padding(horizontal = 20.dp, vertical = 14.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Manage Saved Host",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.TextPrimary,
                )
                Text(
                    text = "Edit address, test connection, reset TOFU cert, or remove ${host.profile.name}",
                    style = MaterialTheme.typography.bodySmall,
                    color = CynthiaPalette.TextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                OneUiPillActionButton(
                    label = "Edit Host",
                    icon = CynthiaIcon.SLIDERS,
                    onClick = { callbacks.onOpenEditHost(host.profile.id) },
                )
                OneUiPillActionButton(
                    label = "Remove",
                    icon = CynthiaIcon.TRASH,
                    danger = true,
                    onClick = { callbacks.onDeleteHost(host.profile.id) },
                )
            }
        }
    }
}

@Composable
private fun AboutSettingsPanel() {
    SettingReadoutRow("Application", "Native Kotlin multi-module Android TV client", "Cynthia TV (com.cynthia.tv)")
    SettingReadoutRow("Video Pipeline", "Hardware overlay zero-copy MediaCodec", "H.265 Main10 HDR10 (SurfaceView)")
    SettingReadoutRow("Transport", "Opportunistic :47991 QR + Direct :47990 TOFU HTTPS", "Vibepollo Native WebRTC")
}

@Composable
private fun SettingReadoutRow(title: String, subtitle: String, value: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(16.dp))
            .padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = CynthiaPalette.TextSecondary)
        }
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium.copy(
                fontFamily = CynthiaFonts.Accent,
                fontFeatureSettings = "tnum",
            ),
            fontWeight = FontWeight.Bold,
            color = CynthiaPalette.Periwinkle,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun <T> SettingSegmentRow(
    title: String,
    subtitle: String,
    options: List<Pair<T, String>>,
    selected: T,
    onSelect: (T) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(16.dp))
            .padding(horizontal = 20.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = CynthiaPalette.TextSecondary)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((value, label) in options) {
                val active = value == selected
                Button(
                    onClick = { onSelect(value) },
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
                    scale = ButtonDefaults.scale(focusedScale = 1.03f),
                ) {
                    Text(label, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun SettingStepperRow(
    title: String,
    subtitle: String,
    valueLabel: String,
    onDecrement: () -> Unit,
    onIncrement: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(16.dp))
            .padding(horizontal = 20.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = CynthiaPalette.TextPrimary)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = CynthiaPalette.TextSecondary)
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Button(
                onClick = onDecrement,
                shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
                colors = ButtonDefaults.colors(
                    containerColor = CynthiaPalette.BgSurfaceDeep,
                    focusedContainerColor = CynthiaPalette.Accent,
                    contentColor = CynthiaPalette.TextPrimary,
                    focusedContentColor = CynthiaPalette.TextPrimary,
                ),
                border = ButtonDefaults.border(
                    border = Border(BorderStroke(1.dp, CynthiaPalette.BorderSubtle)),
                    focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
                ),
                glow = ButtonDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
            ) {
                Text("-", fontWeight = FontWeight.Bold)
            }
            Text(
                text = valueLabel,
                style = MaterialTheme.typography.titleSmall.copy(
                    fontFamily = CynthiaFonts.Accent,
                    fontFeatureSettings = "tnum",
                ),
                fontWeight = FontWeight.Bold,
                color = CynthiaPalette.Periwinkle,
            )
            Button(
                onClick = onIncrement,
                shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
                colors = ButtonDefaults.colors(
                    containerColor = CynthiaPalette.BgSurfaceDeep,
                    focusedContainerColor = CynthiaPalette.Accent,
                    contentColor = CynthiaPalette.TextPrimary,
                    focusedContentColor = CynthiaPalette.TextPrimary,
                ),
                border = ButtonDefaults.border(
                    border = Border(BorderStroke(1.dp, CynthiaPalette.BorderSubtle)),
                    focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
                ),
                glow = ButtonDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
            ) {
                Text("+", fontWeight = FontWeight.Bold)
            }
        }
    }
}
