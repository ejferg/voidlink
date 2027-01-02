package com.cynthia.uitv.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme

object CynthiaPalette {
    val BgCanvas = Color(0xFF0B0D12)
    val BgCanvasDeep = Color(0xFF06070A)
    val Surface = Color(0xFF171A21)
    val SurfaceHover = Color(0xFF1F242E)
    val Accent = Color(0xFF387AFF)
    val Green = Color(0xFF2FD070)
    val Danger = Color(0xFFFF4F5E)
    val TextPrimary = Color(0xFFF5F7FB)
    val TextSecondary = Color(0xFFA1A9BA)
    val FocusRing = Color(0xFFFFFFFF)
}

@OptIn(ExperimentalTvMaterial3Api::class)
private val CynthiaTvDarkColors = darkColorScheme(
    primary = CynthiaPalette.Accent,
    onPrimary = Color.White,
    secondary = CynthiaPalette.Green,
    onSecondary = CynthiaPalette.BgCanvas,
    background = CynthiaPalette.BgCanvas,
    onBackground = CynthiaPalette.TextPrimary,
    surface = CynthiaPalette.Surface,
    onSurface = CynthiaPalette.TextPrimary,
    surfaceVariant = CynthiaPalette.SurfaceHover,
    onSurfaceVariant = CynthiaPalette.TextSecondary,
    error = CynthiaPalette.Danger,
    onError = Color.White,
)

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun OneUiCynthiaTvTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = CynthiaTvDarkColors,
        content = content,
    )
}
