package com.voidlink.uitv.overlay

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.voidlink.core.webrtc.StreamTelemetrySnapshot
import com.voidlink.uitv.theme.VoidLinkPalette

/**
 * Lightweight 1 Hz Hardware & Tailscale WAN Telemetry HUD Overlay.
 *
 * Strictly mounted ONLY inside `if (state.telemetryHudEnabled)` in [VoidLinkTvAppShell]
 * so zero GPU overdraw or Compose redraws occur during 4K60 100+ Mbps gameplay when hidden.
 */
@Composable
fun TelemetryHudOverlay(
    snapshot: StreamTelemetrySnapshot,
) {
    val iceTint = when {
        snapshot.activeIcePair.isRelay -> VoidLinkPalette.Danger
        snapshot.activeIcePair.isTailscaleDirect -> VoidLinkPalette.Accent
        else -> VoidLinkPalette.Green
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        contentAlignment = Alignment.TopStart,
    ) {
        Column(
            modifier = Modifier
                .clip(RoundedCornerShape(14.dp))
                .background(Color(0xE60B0D12))
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                HudMetric("VIDEO", "${snapshot.resolutionLabel} ${snapshot.codecLabel}")
                HudMetric(
                    label = "RANGE",
                    value = snapshot.hdrLabel,
                    valueColor = if (snapshot.hdr10Active) VoidLinkPalette.Green else VoidLinkPalette.TextPrimary,
                )
                HudMetric("FPS", snapshot.fpsLabel)
                HudMetric("BITRATE", snapshot.bitrateLabel)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                HudMetric("DECODE", snapshot.decodeMsLabel)
                HudMetric("RTT/JIT", snapshot.rttJitterLabel)
                HudMetric("LOSS", snapshot.lossLabel)
                HudMetric("ICE", snapshot.icePairLabel, valueColor = iceTint)
            }
        }
    }
}

@Composable
private fun HudMetric(
    label: String,
    value: String,
    valueColor: Color = VoidLinkPalette.TextPrimary,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.SemiBold,
            color = VoidLinkPalette.TextSecondary,
        )
        Text(
            text = value,
            fontSize = 12.sp,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Bold,
            color = valueColor,
        )
    }
}
