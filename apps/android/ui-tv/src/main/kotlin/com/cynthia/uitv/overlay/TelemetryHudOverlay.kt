package com.cynthia.uitv.overlay

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.cynthia.core.webrtc.StreamTelemetrySnapshot
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaPalette

/**
 * Lightweight 1 Hz Hardware & Tailscale WAN Telemetry HUD Overlay.
 *
 * Strictly mounted ONLY inside `if (state.telemetryHudEnabled)` in [CynthiaTvAppShell]
 * so zero GPU overdraw or Compose redraws occur during 4K60 100+ Mbps gameplay when hidden.
 */
@Composable
fun TelemetryHudOverlay(
    snapshot: StreamTelemetrySnapshot,
) {
    val iceTint = when {
        snapshot.activeIcePair.isRelay -> CynthiaPalette.Danger
        snapshot.activeIcePair.isTailscaleDirect -> CynthiaPalette.Periwinkle
        else -> CynthiaPalette.OnlineText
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
                .background(CynthiaPalette.SurfaceOverlay)
                .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(14.dp))
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                HudMetric("VIDEO", "${snapshot.resolutionLabel} ${snapshot.codecLabel}")
                HudMetric(
                    label = "RANGE",
                    value = snapshot.hdrLabel,
                    valueColor = if (snapshot.hdr10Active) CynthiaPalette.OnlineText else CynthiaPalette.Periwinkle,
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
    valueColor: Color = CynthiaPalette.Periwinkle,
) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontFamily = CynthiaFonts.Accent,
            fontWeight = FontWeight.Medium,
            color = CynthiaPalette.TextSecondary,
        )
        Text(
            text = value,
            fontSize = 12.sp,
            fontFamily = CynthiaFonts.Accent,
            fontWeight = FontWeight.Bold,
            color = valueColor,
            style = androidx.compose.ui.text.TextStyle(fontFeatureSettings = "tnum"),
        )
    }
}
