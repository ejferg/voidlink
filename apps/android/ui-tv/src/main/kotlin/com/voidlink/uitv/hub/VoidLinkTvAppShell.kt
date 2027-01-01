package com.voidlink.uitv.hub

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.voidlink.core.model.StreamProfilePreset
import com.voidlink.core.webrtc.HardwareVideoSurfaceProvider
import com.voidlink.uitv.theme.OneUiVoidLinkTvTheme
import com.voidlink.uitv.theme.VoidLinkPalette
import com.voidlink.uitv.video.HardwareVideoSurfaceHost

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun VoidLinkTvAppShell(
    surfaceProvider: HardwareVideoSurfaceProvider? = null,
    isStreaming: Boolean = false,
) {
    OneUiVoidLinkTvTheme {
        if (isStreaming && surfaceProvider != null) {
            Box(modifier = Modifier.fillMaxSize()) {
                HardwareVideoSurfaceHost(surfaceProvider = surfaceProvider)
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .background(VoidLinkPalette.BgCanvas)
                    .padding(horizontal = 48.dp, vertical = 36.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = "VoidLink TV",
                    style = MaterialTheme.typography.headlineLarge,
                    color = VoidLinkPalette.TextPrimary,
                )
                Text(
                    text = "Direct :47990 TOFU HTTPS • ${StreamProfilePreset.LocalGigE.label} & ${StreamProfilePreset.RemoteTailscaleWan.label}",
                    style = MaterialTheme.typography.bodyLarge,
                    color = VoidLinkPalette.TextSecondary,
                )
            }
        }
    }
}
