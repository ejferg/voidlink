package com.cynthia.uitv.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme

object CynthiaPalette {
    // Canvas & Satin Surfaces (Deep Orbit)
    val BgCanvas = Color(0xFF0D1021)
    val BgCanvasDeep = Color(0xFF0E1226)
    val Surface = Color(0xFF131830)
    val SurfaceHover = Color(0xFF1A2140)
    val SurfaceOverlay = Color(0xF00D1021)
    val BorderSubtle = Color(0x24A9B8FF)
    val BorderStrong = Color(0x47A9B8FF)

    // Brand Accents & 10-Foot Contrast Pairing
    val Periwinkle = Color(0xFFA9B8FF)
    val Accent = Color(0xFF7C6AE6)
    val AccentHover = Color(0xFF8B7BF0)
    val TextPrimary = Color(0xFFEEF1FA)
    val TextSecondary = Color(0xFFB4BEE0)
    val TextMuted = Color(0xFF7E88B0)
    val FocusRing = Color(0xFFEEF1FA)

    // Harmonized Semantic Status
    val Green = Color(0xFF22C55E)
    val OnlineText = Color(0xFF86EFAC)
    val Warning = Color(0xFFFDE047)
    val DangerBg = Color(0xFF351728)
    val DangerActive = Color(0xFF7B2846)
    val DangerBorder = Color(0x52FF8FA3)
    val Danger = Color(0xFFFF8FA3)
}

@OptIn(ExperimentalTvMaterial3Api::class)
private val CynthiaTvDarkColors = darkColorScheme(
    primary = CynthiaPalette.Accent,
    onPrimary = CynthiaPalette.TextPrimary,
    secondary = CynthiaPalette.Periwinkle,
    onSecondary = CynthiaPalette.BgCanvas,
    background = CynthiaPalette.BgCanvas,
    onBackground = CynthiaPalette.TextPrimary,
    surface = CynthiaPalette.Surface,
    onSurface = CynthiaPalette.TextPrimary,
    surfaceVariant = CynthiaPalette.SurfaceHover,
    onSurfaceVariant = CynthiaPalette.TextSecondary,
    error = CynthiaPalette.Danger,
    onError = CynthiaPalette.BgCanvas,
)

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun OneUiCynthiaTvTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = CynthiaTvDarkColors,
        content = content,
    )
}
