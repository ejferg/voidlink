package com.voidlink.uitv.theme

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

enum class VoidLinkIcon {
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
}

/**
 * Lightweight 1.85dp-stroke monochrome vector icons matching `packages/client-ui/src/ui/icons.js`.
 * Draws directly on a Compose [Canvas] with zero Material icon-pack APK/RAM overhead.
 */
@Composable
fun VoidLinkMonochromeIcon(
    icon: VoidLinkIcon,
    modifier: Modifier = Modifier,
    size: Dp = 22.dp,
    tint: Color = VoidLinkPalette.TextPrimary,
    strokeWidth: Dp = 1.85.dp,
) {
    Canvas(modifier = modifier.size(size)) {
        val stroke = Stroke(
            width = strokeWidth.toPx(),
            cap = StrokeCap.Round,
            join = StrokeJoin.Round,
        )
        drawVoidLinkGlyph(icon, tint, stroke)
    }
}

internal fun DrawScope.drawVoidLinkGlyph(
    icon: VoidLinkIcon,
    tint: Color,
    stroke: Stroke,
) {
    val w = size.width
    val h = size.height
    fun pt(x: Float, y: Float) = Offset(w * (x / 24f), h * (y / 24f))

    when (icon) {
        VoidLinkIcon.MONITOR -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(2f, 3f),
                size = Size(w * (20f / 24f), h * (14f / 24f)),
                cornerRadius = CornerRadius(w * (2f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(8f, 21f), pt(16f, 21f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(12f, 17f), pt(12f, 21f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.GAMEPAD -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(2f, 6f),
                size = Size(w * (20f / 24f), h * (12f / 24f)),
                cornerRadius = CornerRadius(w * (5f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(6f, 12f), pt(10f, 12f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(8f, 10f), pt(8f, 14f), stroke.width, StrokeCap.Round)
            drawCircle(tint, radius = w * 0.05f, center = pt(15.5f, 10.5f))
            drawCircle(tint, radius = w * 0.05f, center = pt(17.5f, 13.5f))
        }

        VoidLinkIcon.VOLUME -> {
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
            drawArc(tint, -45f, 90f, false, pt(12f, 8f), Size(w * 0.35f, h * 0.35f), style = stroke)
        }

        VoidLinkIcon.WIFI -> {
            drawArc(tint, 220f, 100f, false, pt(3f, 6f), Size(w * 0.75f, h * 0.75f), style = stroke)
            drawArc(tint, 225f, 90f, false, pt(7f, 10f), Size(w * 0.42f, h * 0.42f), style = stroke)
            drawCircle(tint, radius = w * 0.06f, center = pt(12f, 19f))
        }

        VoidLinkIcon.INFO -> {
            drawCircle(tint, radius = w * 0.41f, center = pt(12f, 12f), style = stroke)
            drawLine(tint, pt(12f, 11f), pt(12f, 16f), stroke.width, StrokeCap.Round)
            drawCircle(tint, radius = w * 0.045f, center = pt(12f, 8f))
        }

        VoidLinkIcon.SETTINGS -> {
            drawCircle(tint, radius = w * 0.16f, center = pt(12f, 12f), style = stroke)
            drawCircle(tint, radius = w * 0.36f, center = pt(12f, 12f), style = stroke)
        }

        VoidLinkIcon.PLUS -> {
            drawLine(tint, pt(12f, 5f), pt(12f, 19f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(5f, 12f), pt(19f, 12f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.REFRESH -> {
            drawArc(tint, -30f, 290f, false, pt(4f, 4f), Size(w * 0.66f, h * 0.66f), style = stroke)
            drawLine(tint, pt(18f, 4f), pt(20f, 9f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(15f, 8f), pt(20f, 9f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.KEYBOARD -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(2f, 5f),
                size = Size(w * (20f / 24f), h * (14f / 24f)),
                cornerRadius = CornerRadius(w * (2.5f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(6f, 10f), pt(8f, 10f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(11f, 10f), pt(13f, 10f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(16f, 10f), pt(18f, 10f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(7f, 15f), pt(17f, 15f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.MOUSE -> {
            drawRoundRect(
                color = tint,
                topLeft = pt(6f, 2f),
                size = Size(w * (12f / 24f), h * (20f / 24f)),
                cornerRadius = CornerRadius(w * (6f / 24f)),
                style = stroke,
            )
            drawLine(tint, pt(12f, 6f), pt(12f, 10f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.POWER -> {
            drawLine(tint, pt(12f, 2.5f), pt(12f, 11.5f), stroke.width, StrokeCap.Round)
            drawArc(tint, -50f, 280f, false, pt(4.5f, 5.5f), Size(w * 0.625f, h * 0.625f), style = stroke)
        }

        VoidLinkIcon.ZAP -> {
            val path = Path().apply {
                moveTo(pt(13f, 2f).x, pt(13f, 2f).y)
                lineTo(pt(4f, 14f).x, pt(4f, 14f).y)
                lineTo(pt(12f, 14f).x, pt(12f, 14f).y)
                lineTo(pt(11f, 22f).x, pt(11f, 22f).y)
                lineTo(pt(20f, 10f).x, pt(20f, 10f).y)
                lineTo(pt(12f, 10f).x, pt(12f, 10f).y)
                close()
            }
            drawPath(path, tint, style = stroke)
        }

        VoidLinkIcon.LAYERS -> {
            val path = Path().apply {
                moveTo(pt(12f, 3f).x, pt(12f, 3f).y)
                lineTo(pt(21f, 8f).x, pt(21f, 8f).y)
                lineTo(pt(12f, 13f).x, pt(12f, 13f).y)
                lineTo(pt(3f, 8f).x, pt(3f, 8f).y)
                close()
            }
            drawPath(path, tint, style = stroke)
            drawLine(tint, pt(3f, 14f), pt(12f, 19f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(12f, 19f), pt(21f, 14f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.MAXIMIZE -> {
            drawLine(tint, pt(4f, 9f), pt(4f, 4f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(4f, 4f), pt(9f, 4f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(15f, 4f), pt(20f, 4f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(20f, 4f), pt(20f, 9f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(20f, 15f), pt(20f, 20f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(20f, 20f), pt(15f, 20f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(9f, 20f), pt(4f, 20f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(4f, 20f), pt(4f, 15f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.CLOSE -> {
            drawLine(tint, pt(6f, 6f), pt(18f, 18f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(18f, 6f), pt(6f, 18f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.BAR_CHART -> {
            drawLine(tint, pt(6f, 20f), pt(6f, 14f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(12f, 20f), pt(12f, 8f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(18f, 20f), pt(18f, 4f), stroke.width, StrokeCap.Round)
        }

        VoidLinkIcon.SHIELD -> {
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

        VoidLinkIcon.ARROW_LEFT -> {
            drawLine(tint, pt(19f, 12f), pt(5f, 12f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(11f, 6f), pt(5f, 12f), stroke.width, StrokeCap.Round)
            drawLine(tint, pt(11f, 18f), pt(5f, 12f), stroke.width, StrokeCap.Round)
        }
    }
}
