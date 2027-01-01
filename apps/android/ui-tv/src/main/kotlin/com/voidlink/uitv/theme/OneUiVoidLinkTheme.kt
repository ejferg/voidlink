package com.voidlink.uitv.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme

object VoidLinkPalette {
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
private val VoidLinkTvDarkColors = darkColorScheme(
    primary = VoidLinkPalette.Accent,
    onPrimary = Color.White,
    secondary = VoidLinkPalette.Green,
    onSecondary = VoidLinkPalette.BgCanvas,
    background = VoidLinkPalette.BgCanvas,
    onBackground = VoidLinkPalette.TextPrimary,
    surface = VoidLinkPalette.Surface,
    onSurface = VoidLinkPalette.TextPrimary,
    surfaceVariant = VoidLinkPalette.SurfaceHover,
    onSurfaceVariant = VoidLinkPalette.TextSecondary,
    error = VoidLinkPalette.Danger,
    onError = Color.White,
)

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun OneUiVoidLinkTvTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = VoidLinkTvDarkColors,
        content = content,
    )
}
