package com.cynthia.uitv.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Glow
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Typography
import androidx.tv.material3.darkColorScheme
import com.cynthia.uitv.R

/**
 * Single Source of Truth Cynthia UI Design System tokens for Android TV (`:ui-tv`),
 * mirroring `.agents/rules/ui-design-system.md` and `packages/client-ui/src/cynthia-ui/styles.css`.
 */
object CynthiaPalette {
    // Canvas & Satin Surfaces (Deep Orbit)
    val BgCanvas = Color(0xFF0D1021)
    val BgCanvasTopLeft = Color(0xFF181F42)
    val BgCanvasDeep = Color(0xFF0D1021)
    val BgSurfaceDeep = Color(0xFF0E1226)
    val Surface = Color(0xFF131830)               // --cynthia-surface-1
    val SurfaceHover = Color(0xFF1A2140)          // --cynthia-surface-2
    val SurfaceOverlay = Color(0xF00D1021)        // rgba(13, 16, 33, 0.94)
    val BorderSubtle = Color(0x24A9B8FF)          // rgba(169, 184, 255, 0.14)
    val KeylineBorder = BorderSubtle              // Unified subtle periwinkle 1dp keyline
    val BorderStrong = Color(0x47A9B8FF)          // rgba(169, 184, 255, 0.28)

    // Brand Accents & 10-Foot Contrast Pairing
    val Periwinkle = Color(0xFFA9B8FF)            // Sliders, numeric/telemetry, keycap chips, micro-tags, focus glow
    val Accent = Color(0xFF7C6AE6)                // --cynthia-iris (filled active pills/buttons/tabs/wedges + #EEF1FA text)
    val AccentHover = Color(0xFF8B7BF0)           // --cynthia-iris-hover
    val TextPrimary = Color(0xFFEEF1FA)           // --cynthia-pearl (primary text & 2dp focus border)
    val TextSecondary = Color(0xFFB4BEE0)
    val TextMuted = Color(0xFF7E88B0)
    val FocusRing = Color(0xFFEEF1FA)
    val FocusGlowColor = Color(0x47A9B8FF)        // rgba(169, 184, 255, 0.28)

    // Harmonized Semantic Status
    val Green = Color(0xFF22C55E)                 // --cynthia-online-dot
    val OnlineBg = Color(0x2422C55E)              // rgba(34, 197, 94, 0.14)
    val OnlineText = Color(0xFF86EFAC)            // --cynthia-online-text
    val Warning = Color(0xFFFDE047)               // --cynthia-warning-text / bridge-only warning dot
    val WarningBg = Color(0x24FACC15)             // rgba(250, 204, 21, 0.14)
    val WarningText = Color(0xFFFDE047)
    val OfflineDot = Color(0xFF7E88B0)            // --cynthia-text-muted
    val DangerBg = Color(0xFF351728)              // --cynthia-danger-bg
    val DangerActive = Color(0xFF6E2340)          // --cynthia-danger-active
    val DangerBorder = Color(0x52FF8FA3)          // rgba(255, 143, 163, 0.32)
    val Danger = Color(0xFFFF8FA3)                // --cynthia-danger-text

    @OptIn(ExperimentalTvMaterial3Api::class)
    val FocusGlow: Glow = Glow(
        elevationColor = FocusGlowColor,
        elevation = 10.dp,
    )
}

/**
 * Bundled offline-safe Cynthia font families (`res/font` `.ttf` resources):
 * - [Heading]: Outfit (600, 700)
 * - [Body]: DM Sans (400, 500, 600)
 * - [Accent]: Space Grotesk (500, 700) with tabular numerals (`tnum`)
 */
object CynthiaFonts {
    val Heading: FontFamily = FontFamily(
        Font(R.font.outfit_semibold, FontWeight.SemiBold),
        Font(R.font.outfit_bold, FontWeight.Bold),
    )
    val Body: FontFamily = FontFamily(
        Font(R.font.dm_sans_regular, FontWeight.Normal),
        Font(R.font.dm_sans_medium, FontWeight.Medium),
        Font(R.font.dm_sans_semibold, FontWeight.SemiBold),
    )
    val Accent: FontFamily = FontFamily(
        Font(R.font.space_grotesk_medium, FontWeight.Medium),
        Font(R.font.space_grotesk_bold, FontWeight.Bold),
    )
}

/**
 * Zero-allocation GPU ambient canvas gradient matching `--cynthia-bg-ambient`:
 * `radial-gradient(circle at 14% 8%, #181F42 0%, #0D1021 60%)` over `#0D1021` canvas.
 *
 * Applied strictly to non-streaming UI shells (Hub, Settings, Modals, Starting Stream) and
 * completely unmounted during active `SurfaceView` streaming.
 */
fun Modifier.cynthiaAmbientCanvas(): Modifier = this.drawBehind {
    val w = size.width
    val h = size.height
    drawRect(color = CynthiaPalette.BgCanvas)
    val radius = maxOf(w, h).coerceAtLeast(1f) * 0.60f
    drawRect(
        brush = Brush.radialGradient(
            colorStops = arrayOf(
                0.0f to CynthiaPalette.BgCanvasTopLeft,
                1.0f to CynthiaPalette.BgCanvas,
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
private val CynthiaTvTypography = Typography(
    headlineMedium = TextStyle(
        fontFamily = CynthiaFonts.Heading,
        fontWeight = FontWeight.Bold,
        fontSize = 28.sp,
        lineHeight = 34.sp,
    ),
    headlineSmall = TextStyle(
        fontFamily = CynthiaFonts.Heading,
        fontWeight = FontWeight.Bold,
        fontSize = 24.sp,
        lineHeight = 30.sp,
    ),
    titleLarge = TextStyle(
        fontFamily = CynthiaFonts.Heading,
        fontWeight = FontWeight.Bold,
        fontSize = 20.sp,
        lineHeight = 26.sp,
    ),
    titleMedium = TextStyle(
        fontFamily = CynthiaFonts.Heading,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp,
    ),
    titleSmall = TextStyle(
        fontFamily = CynthiaFonts.Heading,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    bodyLarge = TextStyle(
        fontFamily = CynthiaFonts.Body,
        fontWeight = FontWeight.Normal,
        fontSize = 16.sp,
        lineHeight = 22.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = CynthiaFonts.Body,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    bodySmall = TextStyle(
        fontFamily = CynthiaFonts.Body,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 16.sp,
    ),
    labelLarge = TextStyle(
        fontFamily = CynthiaFonts.Body,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    labelMedium = TextStyle(
        fontFamily = CynthiaFonts.Accent,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontFeatureSettings = "tnum",
    ),
    labelSmall = TextStyle(
        fontFamily = CynthiaFonts.Accent,
        fontWeight = FontWeight.Bold,
        fontSize = 11.sp,
        lineHeight = 14.sp,
        fontFeatureSettings = "tnum",
    ),
)

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun OneUiCynthiaTvTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = CynthiaTvDarkColors,
        typography = CynthiaTvTypography,
        content = content,
    )
}
