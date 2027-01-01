package com.voidlink.uitv.settings

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.voidlink.core.input.StickMouseCurve
import com.voidlink.core.model.StreamProfilePreset
import com.voidlink.core.model.StreamProfileType
import com.voidlink.core.model.VideoCodec
import com.voidlink.core.model.VideoPacingMode
import com.voidlink.uitv.hub.OneUiPillActionButton
import com.voidlink.uitv.state.BitrateStepCatalog
import com.voidlink.uitv.state.SettingsCategory
import com.voidlink.uitv.state.VoidLinkTvCallbacks
import com.voidlink.uitv.state.VoidLinkTvUiState
import com.voidlink.uitv.theme.VoidLinkIcon
import com.voidlink.uitv.theme.VoidLinkMonochromeIcon
import com.voidlink.uitv.theme.VoidLinkPalette

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun VoidLinkSettingsScreen(
    state: VoidLinkTvUiState,
    callbacks: VoidLinkTvCallbacks,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(VoidLinkPalette.BgCanvas)
            .padding(horizontal = 48.dp, vertical = 32.dp),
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
                    icon = VoidLinkIcon.ARROW_LEFT,
                    onClick = callbacks.onCloseSettings,
                )
                Text(
                    text = "Settings",
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    color = VoidLinkPalette.TextPrimary,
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
                    .fillMaxHeight(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                for (category in SettingsCategory.entries) {
                    val selected = category == state.settingsCategory
                    Button(
                        onClick = { callbacks.onSelectSettingsCategory(category) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = ButtonDefaults.shape(RoundedCornerShape(14.dp)),
                        colors = ButtonDefaults.colors(
                            containerColor = if (selected) VoidLinkPalette.Accent else VoidLinkPalette.Surface,
                            focusedContainerColor = VoidLinkPalette.Accent,
                            contentColor = VoidLinkPalette.TextPrimary,
                            focusedContentColor = Color.White,
                        ),
                        border = ButtonDefaults.border(
                            focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing)),
                        ),
                        scale = ButtonDefaults.scale(focusedScale = 1.03f),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            VoidLinkMonochromeIcon(category.icon, size = 20.dp, tint = Color.White)
                            Text(text = category.label, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }

            // Right Panel
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                when (state.settingsCategory) {
                    SettingsCategory.VIDEO -> VideoSettingsPanel(state, callbacks)
                    SettingsCategory.CONTROLLER -> ControllerSettingsPanel(state, callbacks)
                    SettingsCategory.AUDIO -> AudioSettingsPanel(state, callbacks)
                    SettingsCategory.CONNECTION -> ConnectionSettingsPanel(state)
                    SettingsCategory.ABOUT -> AboutSettingsPanel()
                }
            }
        }
    }
}

@Composable
private fun VideoSettingsPanel(
    state: VoidLinkTvUiState,
    callbacks: VoidLinkTvCallbacks,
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
    state: VoidLinkTvUiState,
    callbacks: VoidLinkTvCallbacks,
) {
    SettingReadoutRow(
        title = "Active Controller Profile",
        subtitle = "Bluetooth & 2.4 GHz USB dongle (Razer Wolverine V3 Pro 8K / Xbox / PS)",
        value = state.connectedControllerLabel,
    )

    SettingStepperRow(
        title = "Stick Deadzone",
        subtitle = "Inner analog deadzone filter (5% default for Razer Wolverine V3 Pro)",
        valueLabel = "${state.stickDeadzonePct}%",
        onDecrement = { callbacks.onUpdateDeadzonePct((state.stickDeadzonePct - 1).coerceAtLeast(0)) },
        onIncrement = { callbacks.onUpdateDeadzonePct((state.stickDeadzonePct + 1).coerceAtMost(25)) },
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
    state: VoidLinkTvUiState,
    callbacks: VoidLinkTvCallbacks,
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
private fun ConnectionSettingsPanel(state: VoidLinkTvUiState) {
    val host = state.selectedHost
    SettingReadoutRow("Active Host", "Selected Vibepollo host", host?.profile?.name ?: "-")
    SettingReadoutRow("Direct Endpoint", "TOFU X.509 SHA-256 pinned HTTPS", host?.let { "https://${it.profile.hostAddress}:${it.profile.vibepolloPort}" } ?: "-")
    SettingReadoutRow("Route", "Direct LAN vs Tailscale WireGuard", host?.route?.badgeLabel ?: "-")
    SettingReadoutRow("VPN Transport", "Android ConnectivityManager TRANSPORT_VPN", state.vpnState.badgeLabel)
}

@Composable
private fun AboutSettingsPanel() {
    SettingReadoutRow("Application", "Native Kotlin multi-module Android TV client", "VoidLink TV (com.voidlink.tv)")
    SettingReadoutRow("Video Pipeline", "Hardware overlay zero-copy MediaCodec", "H.265 Main10 HDR10 (SurfaceView)")
    SettingReadoutRow("Transport", "Opportunistic :47991 QR + Direct :47990 TOFU HTTPS", "Vibepollo Native WebRTC")
}

@Composable
private fun SettingReadoutRow(title: String, subtitle: String, value: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(VoidLinkPalette.Surface)
            .padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = VoidLinkPalette.TextPrimary)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = VoidLinkPalette.TextSecondary)
        }
        Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = VoidLinkPalette.Accent)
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
            .background(VoidLinkPalette.Surface)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = VoidLinkPalette.TextPrimary)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = VoidLinkPalette.TextSecondary)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for ((value, label) in options) {
                val active = value == selected
                Button(
                    onClick = { onSelect(value) },
                    shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
                    colors = ButtonDefaults.colors(
                        containerColor = if (active) VoidLinkPalette.Accent else VoidLinkPalette.BgCanvas,
                        focusedContainerColor = VoidLinkPalette.Accent,
                        contentColor = VoidLinkPalette.TextPrimary,
                        focusedContentColor = Color.White,
                    ),
                    border = ButtonDefaults.border(
                        focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing)),
                    ),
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
            .background(VoidLinkPalette.Surface)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = VoidLinkPalette.TextPrimary)
            Text(subtitle, style = MaterialTheme.typography.bodySmall, color = VoidLinkPalette.TextSecondary)
        }
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Button(
                onClick = onDecrement,
                shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
                colors = ButtonDefaults.colors(
                    containerColor = VoidLinkPalette.BgCanvas,
                    focusedContainerColor = VoidLinkPalette.Accent,
                ),
                border = ButtonDefaults.border(focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing))),
            ) {
                Text("-", fontWeight = FontWeight.Bold)
            }
            Text(valueLabel, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = VoidLinkPalette.TextPrimary)
            Button(
                onClick = onIncrement,
                shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
                colors = ButtonDefaults.colors(
                    containerColor = VoidLinkPalette.BgCanvas,
                    focusedContainerColor = VoidLinkPalette.Accent,
                ),
                border = ButtonDefaults.border(focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing))),
            ) {
                Text("+", fontWeight = FontWeight.Bold)
            }
        }
    }
}
