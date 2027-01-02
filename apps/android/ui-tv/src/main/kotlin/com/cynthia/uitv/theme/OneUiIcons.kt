package com.cynthia.uitv.theme

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.cos
import kotlin.math.sin

enum class CynthiaIcon {
    MONITOR,
    GAMEPAD,
    VOLUME,
    WIFI,
    INFO,
    SETTINGS,
    PLUS,
    REFRESH,
    KEYBOARD,
    MOUSE,
    POWER,
    ZAP,
    LAYERS,
    MAXIMIZE,
    CLOSE,
    BAR_CHART,
    SHIELD,
    ARROW_LEFT,
    MORE_HORIZONTAL,
    SLIDERS,
    TRASH,
    DISCONNECT,
    QUIT,
    CHECK,
    CHEVRON_DOWN,
}

/**
 * Official wordmark-free Cynthia Crescent-Play vector emblem rendered natively on Compose Canvas.
 */
@Composable
fun CynthiaEmblemIcon(
    modifier: Modifier = Modifier,
    size: Dp = 24.dp,
) {
    Canvas(modifier = modifier.size(size)) {
        val sx = this.size.width / 32f
        val sy = this.size.height / 32f

        // Outer subtle Nebula Iris orbital arc
        drawArc(
            color = CynthiaPalette.Accent.copy(alpha = 0.65f),
            startAngle = -35f,
            sweepAngle = 250f,
            useCenter = false,
            topLeft = Offset(3.8f * sx, 3.8f * sy),
            size = Size(24.4f * sx, 24.4f * sy),
            style = Stroke(width = 1.5f * sx, cap = StrokeCap.Round),
        )

        // Waxing lunar crescent C (outer circle minus offset inner circle)
        val crescentBrush = Brush.linearGradient(
            colorStops = arrayOf(
                0.0f to CynthiaPalette.TextPrimary,
                0.45f to CynthiaPalette.Periwinkle,
                1.0f to CynthiaPalette.Accent,
            ),
            start = Offset(4f * sx, 4f * sy),
            end = Offset(26f * sx, 28f * sy),
        )
        val crescentPath = Path().apply {
            fillType = PathFillType.EvenOdd
            addOval(Rect(5.8f * sx, 5.8f * sy, 26.2f * sx, 26.2f * sy))
            addOval(Rect(10.5f * sx, 7.9f * sy, 26.7f * sx, 24.1f * sy))
        }
        drawPath(path = crescentPath, brush = crescentBrush)

        // Frosted Moonlight Pearl play prism
        val playPath = Path().apply {
            moveTo(15.2f * sx, 11.4f * sy)
            lineTo(23.6f * sx, 16.0f * sy)
            lineTo(15.2f * sx, 20.6f * sy)
            close()
        }
        drawPath(path = playPath, color = CynthiaPalette.TextPrimary)
    }
}

/**
 * Lightweight 24x24 1.85dp-stroke monochrome vector icons matching `packages/client-ui/src/ui/icons.js`.
 * Draws directly on a Compose [Canvas] with zero Material icon-pack APK/RAM overhead.
 */
@Composable
fun CynthiaMonochromeIcon(
    icon: CynthiaIcon,
    modifier: Modifier = Modifier,
    size: Dp = 22.dp,
    tint: Color = CynthiaPalette.TextPrimary,
    strokeWidth: Dp = 1.85.dp,
) {
    Canvas(modifier = modifier.size(size)) {
        val stroke = Stroke(
            width = strokeWidth.toPx(),
            cap = StrokeCap.Round,
            join = StrokeJoin.Round,
        )
        drawCynthiaGlyph(icon = icon, tint = tint, stroke = stroke, glyphSize = this.size)
    }
}

/**
 * Renders a 24x24 monochrome glyph scaled cleanly to [glyphSize] (defaults to `this.size`).
 * Callers drawing inside a larger Canvas (e.g. Radial Menu) MUST pass an explicit [glyphSize]
 * such as `Size(24.dp.toPx(), 24.dp.toPx())` after `translate(...)`.
 */
internal fun DrawScope.drawCynthiaGlyph(
    icon: CynthiaIcon,
    tint: Color,
    stroke: Stroke,
    glyphSize: Size = this.size,
) {
    val w = glyphSize.width
    val h = glyphSize.height
    fun pt(x: Float, y: Float) = Offset(w * (x / 24f), h * (y / 24f))
    fun sz(sw: Float, sh: Float) = Size(w * (sw / 24f), h * (sh / 24f))

    when (icon) {
        CynthiaIcon.MONITOR -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(2f, 3f),
                size = sz(20f, 14f),
                cornerRadius = CornerRadius(w * (2.5f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(8f, 21f), pt(16f, 21f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(12f, 17f), pt(12f, 21f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.GAMEPAD -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(2f, 6f),
                size = sz(20f, 12f),
                cornerRadius = CornerRadius(w * (6f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(6f, 12f), pt(10f, 12f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(8f, 10f), pt(8f, 14f), stroke.width, StrokeCap.Round)
            drawCircle(tint, radius = w * (1.05f / 24f), center = pt(15.5f, 11f))
            drawCircle(tint, radius = w * (1.05f / 24f), center = pt(17.5f, 13f))
        }

        CynthiaIcon.VOLUME -> {
            val path = Path().apply {
                moveTo(pt(11f, 5f).x, pt(11f, 5f).y)
                lineTo(pt(6f, 9f).x, pt(6f, 9f).y)
                lineTo(pt(2f, 9f).x, pt(2f, 9f).y)
                lineTo(pt(2f, 15f).x, pt(2f, 15f).y)
                lineTo(pt(6f, 15f).x, pt(6f, 15f).y)
                lineTo(pt(11f, 19f).x, pt(11f, 19f).y)
                close()
            }
            drawPath(path, tint, style = stroke)
            drawArc(tint, -45f, 90f, false, pt(11f, 7f), sz(10f, 10f), style = stroke)
            drawArc(tint, -45f, 90f, false, pt(9f, 4f), sz(16f, 16f), style = stroke)
        }

        CynthiaIcon.WIFI -> {
            drawArc(tint, 225f, 90f, false, pt(1.5f, 5.5f), sz(21f, 21f), style = stroke)
            drawArc(tint, 225f, 90f, false, pt(5f, 9.5f), sz(14f, 14f), style = stroke)
            drawArc(tint, 225f, 90f, false, pt(8.5f, 13.5f), sz(7f, 7f), style = stroke)
            drawCircle(tint, radius = w * (1.15f / 24f), center = pt(12f, 20f))
        }

        CynthiaIcon.INFO -> {
            drawCircle(tint, radius = w * (9.5f / 24f), center = pt(12f, 12f), style = stroke)
            drawLine(tint, pt(12f, 16f), pt(12f, 12f), stroke.width, StrokeCap.Round)
            drawCircle(tint, radius = w * (1.0f / 24f), center = pt(12f, 8f))
        }

        CynthiaIcon.SETTINGS -> {
            // Proper 8-tooth rounded gear matching packages/client-ui/src/ui/icons.js
            drawCircle(tint, radius = w * (3.1f / 24f), center = pt(12f, 12f), style = stroke)
            val gearPath = Path()
            val teeth = 8
            val rOuter = 9.4f
            val rInner = 6.7f
            val toothHalfDeg = 9.5
            val valleyHalfDeg = 13.0
            var first = true
            for (i in 0 until teeth) {
                val baseDeg = i * (360.0 / teeth) - 90.0
                val anglesAndRadii = listOf(
                    (baseDeg - valleyHalfDeg) to rInner,
                    (baseDeg - toothHalfDeg) to rOuter,
                    (baseDeg + toothHalfDeg) to rOuter,
                    (baseDeg + valleyHalfDeg) to rInner,
                )
                for ((deg, r) in anglesAndRadii) {
                    val rad = Math.toRadians(deg)
                    val px = 12f + (r * cos(rad)).toFloat()
                    val py = 12f + (r * sin(rad)).toFloat()
                    val p = pt(px, py)
                    if (first) {
                        gearPath.moveTo(p.x, p.y)
                        first = false
                    } else {
                        gearPath.lineTo(p.x, p.y)
                    }
                }
            }
            gearPath.close()
            drawPath(gearPath, tint, style = stroke)
        }

        CynthiaIcon.PLUS -> {
            drawLine(tint, pt(12f, 5f), pt(12f, 19f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(5f, 12f), pt(19f, 12f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.REFRESH -> {
            // Connected circular refresh arrow matching icons.js:
            // M21 12 a9 9 0 1 1 -2.64 -6.36 + arrowhead at (21,3)->(21,9)->(15,9)
            drawArc(
                color = tint,
                startAngle = 0f,
                sweepAngle = 315f,
                useCenter = false,
                topLeft = pt(3f, 3f),
                size = sz(18f, 18f),
                style = stroke,
            )
            // Connect arc end (18.36, 5.64) cleanly into the arrowhead corner (21, 9)
            drawLine(tint, pt(18.36f, 5.64f), pt(21f, 8.6f), stroke.width, StrokeCap.Round)
            val arrow = Path().apply {
                moveTo(pt(21f, 3f).x, pt(21f, 3f).y)
                lineTo(pt(21f, 9f).x, pt(21f, 9f).y)
                lineTo(pt(15f, 9f).x, pt(15f, 9f).y)
            }
            drawPath(arrow, tint, style = stroke)
        }

        CynthiaIcon.KEYBOARD -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(2f, 5f),
                size = sz(20f, 14f),
                cornerRadius = CornerRadius(w * (3f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(6f, 9f), pt(8f, 9f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(11f, 9f), pt(13f, 9f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(16f, 9f), pt(18f, 9f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(6f, 13f), pt(8f, 13f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(11f, 13f), pt(18f, 13f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(7f, 16f), pt(17f, 16f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.MOUSE -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(6f, 2f),
                size = sz(12f, 20f),
                cornerRadius = CornerRadius(w * (6f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(12f, 6f), pt(12f, 10f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.POWER -> {
            drawLine(tint, pt(12f, 2f), pt(12f, 12f), stroke.width, StrokeCap.Round)
            drawArc(
                color = tint,
                startAngle = -45f,
                sweepAngle = 270f,
                useCenter = false,
                topLeft = pt(3f, 3f),
                size = sz(18f, 18f),
                style = stroke,
            )
        }

        CynthiaIcon.ZAP -> {
            val path = Path().apply {
                moveTo(pt(13f, 2f).x, pt(13f, 2f).y)
                lineTo(pt(3f, 14f).x, pt(3f, 14f).y)
                lineTo(pt(12f, 14f).x, pt(12f, 14f).y)
                lineTo(pt(11f, 22f).x, pt(11f, 22f).y)
                lineTo(pt(21f, 10f).x, pt(21f, 10f).y)
                lineTo(pt(12f, 10f).x, pt(12f, 10f).y)
                close()
            }
            drawPath(path, tint, style = stroke)
        }

        CynthiaIcon.LAYERS -> {
            val top = Path().apply {
                moveTo(pt(12f, 2f).x, pt(12f, 2f).y)
                lineTo(pt(2f, 7f).x, pt(2f, 7f).y)
                lineTo(pt(12f, 12f).x, pt(12f, 12f).y)
                lineTo(pt(22f, 7f).x, pt(22f, 7f).y)
                close()
            }
            drawPath(top, tint, style = stroke)
            val mid = Path().apply {
                moveTo(pt(2f, 12f).x, pt(2f, 12f).y)
                lineTo(pt(12f, 17f).x, pt(12f, 17f).y)
                lineTo(pt(22f, 12f).x, pt(22f, 12f).y)
            }
            drawPath(mid, tint, style = stroke)
            val bot = Path().apply {
                moveTo(pt(2f, 17f).x, pt(2f, 17f).y)
                lineTo(pt(12f, 22f).x, pt(12f, 22f).y)
                lineTo(pt(22f, 17f).x, pt(22f, 17f).y)
            }
            drawPath(bot, tint, style = stroke)
        }

        CynthiaIcon.MAXIMIZE -> {
            val tr = Path().apply {
                moveTo(pt(15f, 3f).x, pt(15f, 3f).y)
                lineTo(pt(21f, 3f).x, pt(21f, 3f).y)
                lineTo(pt(21f, 9f).x, pt(21f, 9f).y)
            }
            val bl = Path().apply {
                moveTo(pt(9f, 21f).x, pt(9f, 21f).y)
                lineTo(pt(3f, 21f).x, pt(3f, 21f).y)
                lineTo(pt(3f, 15f).x, pt(3f, 15f).y)
            }
            drawPath(tr, tint, style = stroke)
            drawPath(bl, tint, style = stroke)
            drawLine(tint, pt(21f, 3f), pt(14f, 10f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(3f, 21f), pt(10f, 14f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.CLOSE -> {
            drawLine(tint, pt(18f, 6f), pt(6f, 18f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(6f, 6f), pt(18f, 18f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.BAR_CHART -> {
            drawLine(tint, pt(6f, 20f), pt(6f, 14f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(12f, 20f), pt(12f, 4f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(18f, 20f), pt(18f, 10f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.SHIELD -> {
            val path = Path().apply {
                moveTo(pt(12f, 2.5f).x, pt(12f, 2.5f).y)
                lineTo(pt(20f, 6f).x, pt(20f, 6f).y)
                lineTo(pt(20f, 12f).x, pt(20f, 12f).y)
                lineTo(pt(12f, 21f).x, pt(12f, 21f).y)
                lineTo(pt(4f, 12f).x, pt(4f, 12f).y)
                lineTo(pt(4f, 6f).x, pt(4f, 6f).y)
                close()
            }
            drawPath(path, tint, style = stroke)
        }

        CynthiaIcon.ARROW_LEFT -> {
            drawLine(tint, pt(19f, 12f), pt(5f, 12f), stroke.width, StrokeCap.Round)
            val chevron = Path().apply {
                moveTo(pt(12f, 19f).x, pt(12f, 19f).y)
                lineTo(pt(5f, 12f).x, pt(5f, 12f).y)
                lineTo(pt(12f, 5f).x, pt(12f, 5f).y)
            }
            drawPath(chevron, tint, style = stroke)
        }

        CynthiaIcon.MORE_HORIZONTAL -> {
            val dotR = w * (1.65f / 24f)
            drawCircle(tint, radius = dotR, center = pt(5f, 12f))
            drawCircle(tint, radius = dotR, center = pt(12f, 12f))
            drawCircle(tint, radius = dotR, center = pt(19f, 12f))
        }

        CynthiaIcon.SLIDERS -> {
            drawLine(tint, pt(4f, 8f), pt(20f, 8f), stroke.width, StrokeCap.Round)
            drawCircle(tint, radius = w * (2.2f / 24f), center = pt(9f, 8f))
            drawLine(tint, pt(4f, 16f), pt(20f, 16f), stroke.width, StrokeCap.Round)
            drawCircle(tint, radius = w * (2.2f / 24f), center = pt(15f, 16f))
        }

        CynthiaIcon.TRASH -> {
            drawLine(tint, pt(3f, 6f), pt(21f, 6f), stroke.width, StrokeCap.Round)
            val body = Path().apply {
                moveTo(pt(19f, 6f).x, pt(19f, 6f).y)
                lineTo(pt(18f, 20f).x, pt(18f, 20f).y)
                lineTo(pt(6f, 20f).x, pt(6f, 20f).y)
                lineTo(pt(5f, 6f).x, pt(5f, 6f).y)
            }
            drawPath(body, tint, style = stroke)
            drawLine(tint, pt(10f, 11f), pt(10f, 16.5f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(14f, 11f), pt(14f, 16.5f), stroke.width, StrokeCap.Round)
            val handle = Path().apply {
                moveTo(pt(9f, 6f).x, pt(9f, 6f).y)
                lineTo(pt(9f, 3.5f).x, pt(9f, 3.5f).y)
                lineTo(pt(15f, 3.5f).x, pt(15f, 3.5f).y)
                lineTo(pt(15f, 6f).x, pt(15f, 6f).y)
            }
            drawPath(handle, tint, style = stroke)
        }

        CynthiaIcon.DISCONNECT -> {
            val door = Path().apply {
                moveTo(pt(9f, 21f).x, pt(9f, 21f).y)
                lineTo(pt(5f, 21f).x, pt(5f, 21f).y)
                lineTo(pt(3f, 19f).x, pt(3f, 19f).y)
                lineTo(pt(3f, 5f).x, pt(3f, 5f).y)
                lineTo(pt(5f, 3f).x, pt(5f, 3f).y)
                lineTo(pt(9f, 3f).x, pt(9f, 3f).y)
            }
            drawPath(door, tint, style = stroke)
            val arrow = Path().apply {
                moveTo(pt(16f, 17f).x, pt(16f, 17f).y)
                lineTo(pt(21f, 12f).x, pt(21f, 12f).y)
                lineTo(pt(16f, 7f).x, pt(16f, 7f).y)
            }
            drawPath(arrow, tint, style = stroke)
            drawLine(tint, pt(21f, 12f), pt(9f, 12f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.QUIT -> {
            drawCircle(tint, radius = w * (9f / 24f), center = pt(12f, 12f), style = stroke)
            drawLine(tint, pt(15f, 9f), pt(9f, 15f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(9f, 9f), pt(15f, 15f), stroke.width, StrokeCap.Round)
        }

        CynthiaIcon.CHECK -> {
            val check = Path().apply {
                moveTo(pt(20f, 6f).x, pt(20f, 6f).y)
                lineTo(pt(9f, 17f).x, pt(9f, 17f).y)
                lineTo(pt(4f, 12f).x, pt(4f, 12f).y)
            }
            drawPath(check, tint, style = stroke)
        }

        CynthiaIcon.CHEVRON_DOWN -> {
            val chevron = Path().apply {
                moveTo(pt(6f, 9f).x, pt(6f, 9f).y)
                lineTo(pt(12f, 15f).x, pt(12f, 15f).y)
                lineTo(pt(18f, 9f).x, pt(18f, 9f).y)
            }
            drawPath(chevron, tint, style = stroke)
        }
    }
}
