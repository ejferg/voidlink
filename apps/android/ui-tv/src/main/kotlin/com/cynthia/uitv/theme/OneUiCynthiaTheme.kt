package com.cynthia.uitv.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme

object CynthiaPalette {
    // Canvas & Satin Surfaces (Deep Orbit)
    val BgCanvas = Color(0xFF0D1021)
    val BgCanvasTopLeft = Color(0xFF181F42)
    val BgCanvasDeep = Color(0xFF080A14)
    val BgSurfaceDeep = Color(0xFF0E1226)
    val Surface = Color(0xFF131830)
    val SurfaceHover = Color(0xFF1A2140)
    val LaunchingCardSurface = Color(0xFF171A21)
    val SurfaceOverlay = Color(0xF20D1021)
    val KeylineBorder = Color.White.copy(alpha = 0.10f)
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
    val Green = Color(0xFF2FD070)
    val OnlineText = Color(0xFF86EFAC)
    val Warning = Color(0xFFF59E0B)
    val WarningText = Color(0xFFFDE047)
    val OfflineDot = Color(0xFF6B7280)
    val DangerBg = Color(0xFF351728)
    val DangerActive = Color(0xFF7B2846)
    val DangerBorder = Color(0x52FF8FA3)
    val Danger = Color(0xFFFF8FA3)
}

/**
 * Zero-allocation GPU ambient canvas gradient matching `packages/client-ui/src/cynthia-ui/styles.css`
 * (`--cynthia-bg-ambient: radial-gradient(circle at 14% 8%, #181F42 0%, #0D1021 60%)`)
 * layered over a top-left to bottom-right deep-space linear fade.
 *
 * Applied strictly to non-streaming UI shells (Hub, Settings, Add/Edit Host) and unmounted during
 * active `SurfaceView` streaming so zero GPU work runs over the hardware video plane.
 */
fun Modifier.cynthiaAmbientCanvas(): Modifier = this.drawBehind {
    val w = size.width
    val h = size.height
    drawRect(
        brush = Brush.linearGradient(
            colors = listOf(
                Color(0xFF121836),
                CynthiaPalette.BgCanvas,
                CynthiaPalette.BgCanvasDeep,
            ),
            start = Offset.Zero,
            end = Offset(w, h),
        )
    )
    val radius = maxOf(w, h).coerceAtLeast(1f) * 0.64f
    drawRect(
        brush = Brush.radialGradient(
            colorStops = arrayOf(
                0.0f to CynthiaPalette.BgCanvasTopLeft.copy(alpha = 0.92f),
                0.42f to Color(0xFF141A36).copy(alpha = 0.48f),
                1.0f to Color.Transparent,
            ),
            center = Offset(w * 0.14f, h * 0.08f),
            radius = radius,
        )
    )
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
