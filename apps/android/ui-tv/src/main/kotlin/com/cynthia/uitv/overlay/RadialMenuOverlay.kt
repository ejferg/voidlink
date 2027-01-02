package com.cynthia.uitv.overlay

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Text
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.RadialMenuGeometry
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.theme.CynthiaEmblemIcon
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.drawCynthiaGlyph
import kotlin.math.cos
import kotlin.math.sin

private data class RadialSector(
    val id: String,
    val title: String,
    val subtitle: String,
    val icon: CynthiaIcon,
    val active: Boolean = false,
    val danger: Boolean = false,
)

/**
 * Compact 340dp Concentric 4-Wedge One UI Radial Menu matching `radial-menu.js`:
 *  - `R_inner = 76dp`, `R_outer = 162dp`, `midRadius = 119dp`
 *  - Constant-width `6dp` **parallel straight** divider channels computed via
 *    `thetaInner = asin((gapPx / 2f) / rInnerPx)` and `thetaOuter = asin((gapPx / 2f) / rOuterPx)`
 *  - Crisp `24dp` monochrome icons dead-centered on each wedge's polar centroid
 *  - Top: PC Toolbox, Right: Stick Mouse, Bottom: Disconnect/Quit (2-wedge sub-ring), Left: Quick Panel
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun RadialMenuOverlay(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    var disconnectSubRing by remember { mutableStateOf(false) }
    var selectedIndex by remember { mutableIntStateOf(0) }
    val focusRequester = remember { FocusRequester() }

    val sectors = if (disconnectSubRing) {
        listOf(
            RadialSector("disconnect", "Disconnect", "Keep app running", CynthiaIcon.DISCONNECT),
            RadialSector("quit", "Quit App", "Close host app", CynthiaIcon.QUIT, danger = true),
        )
    } else {
        listOf(
            RadialSector("pc-toolbox", "PC Toolbox", "Shortcuts & Keys", CynthiaIcon.KEYBOARD),
            RadialSector(
                id = "mouse",
                title = "Stick Mouse",
                subtitle = if (state.stickMouseEnabled) "Active (ON)" else "Currently OFF",
                icon = CynthiaIcon.MOUSE,
                active = state.stickMouseEnabled,
            ),
            RadialSector("disconnect-menu", "Disconnect", "Leave or Quit App", CynthiaIcon.POWER, danger = true),
            RadialSector("quick-settings", "Quick Panel", "HUD, Bitrate, Audio", CynthiaIcon.SETTINGS),
        )
    }

    val safeIndex = selectedIndex.coerceIn(0, sectors.lastIndex)
    val activeSector = sectors[safeIndex]

    fun executeSelected() {
        when (activeSector.id) {
            "disconnect-menu" -> {
                disconnectSubRing = true
                selectedIndex = 0
            }

            "pc-toolbox" -> callbacks.onSelectOverlay(StreamOverlay.PC_TOOLBOX)
            "quick-settings" -> callbacks.onSelectOverlay(StreamOverlay.QUICK_DRAWER)
            "mouse" -> {
                callbacks.onToggleStickMouse()
                callbacks.onSelectOverlay(StreamOverlay.NONE)
            }

            "disconnect" -> {
                callbacks.onSelectOverlay(StreamOverlay.NONE)
                callbacks.onDisconnectStream()
            }

            "quit" -> {
                callbacks.onSelectOverlay(StreamOverlay.NONE)
                callbacks.onQuitHostApp()
            }
        }
    }

    LaunchedEffect(Unit) {
        runCatching { focusRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.72f))
            .focusRequester(focusRequester)
            .focusable()
            .onPreviewKeyEvent { ev ->
                if (ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (ev.key) {
                    Key.DirectionUp -> {
                        selectedIndex = 0
                        true
                    }

                    Key.DirectionRight -> {
                        if (!disconnectSubRing) selectedIndex = 1
                        true
                    }

                    Key.DirectionDown -> {
                        selectedIndex = if (disconnectSubRing) 1 else 2
                        true
                    }

                    Key.DirectionLeft -> {
                        if (!disconnectSubRing) selectedIndex = 3
                        true
                    }

                    Key.Enter, Key.DirectionCenter, Key.ButtonA -> {
                        executeSelected()
                        true
                    }

                    Key.Back, Key.Escape, Key.ButtonB -> {
                        if (disconnectSubRing) {
                            disconnectSubRing = false
                            selectedIndex = 0
                        } else {
                            callbacks.onSelectOverlay(StreamOverlay.NONE)
                        }
                        true
                    }

                    else -> false
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Box(
                modifier = Modifier.size(340.dp),
                contentAlignment = Alignment.Center,
            ) {
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val cx = size.width / 2f
                    val cy = size.height / 2f
                    val rInner = 76.dp.toPx()
                    val rOuter = 162.dp.toPx()
                    val rMid = (rInner + rOuter) / 2f
                    val gapPx = 6.dp.toPx()
                    val iconSizePx = 24.dp.toPx()
                    val iconBox = Size(iconSizePx, iconSizePx)
                    val glyphStroke = Stroke(
                        width = 1.85.dp.toPx(),
                        cap = StrokeCap.Round,
                        join = StrokeJoin.Round,
                    )

                    val wedgeAngles = RadialMenuGeometry.computeParallelWedgeAngles(
                        rInnerPx = rInner,
                        rOuterPx = rOuter,
                        gapPx = gapPx,
                        sectorCount = sectors.size,
                    )
                    val outerRect = Rect(cx - rOuter, cy - rOuter, cx + rOuter, cy + rOuter)
                    val innerRect = Rect(cx - rInner, cy - rInner, cx + rInner, cy + rInner)

                    sectors.forEachIndexed { idx, sector ->
                        val angles = wedgeAngles[idx]
                        val isSel = idx == safeIndex

                        val fillColor = when {
                            isSel && sector.danger -> CynthiaPalette.DangerActive
                            isSel -> CynthiaPalette.Accent
                            sector.active -> CynthiaPalette.Accent.copy(alpha = 0.28f)
                            sector.danger -> Color(0xF0351728)
                            else -> Color(0xF0131830)
                        }
                        val strokeColor = when {
                            isSel -> CynthiaPalette.FocusRing
                            sector.active -> CynthiaPalette.Periwinkle
                            sector.danger -> CynthiaPalette.DangerBorder
                            else -> CynthiaPalette.KeylineBorder
                        }
                        val iconTint = when {
                            isSel -> CynthiaPalette.TextPrimary
                            sector.danger -> CynthiaPalette.Danger
                            else -> CynthiaPalette.TextPrimary.copy(alpha = 0.92f)
                        }
                        val strokePx = (if (isSel) 2.dp else 1.dp).toPx()

                        val wedgePath = Path().apply {
                            arcTo(
                                rect = outerRect,
                                startAngleDegrees = angles.outerStartDeg,
                                sweepAngleDegrees = angles.outerSweepDeg,
                                forceMoveTo = true,
                            )
                            arcTo(
                                rect = innerRect,
                                startAngleDegrees = angles.innerStartDeg + angles.innerSweepDeg,
                                sweepAngleDegrees = -angles.innerSweepDeg,
                                forceMoveTo = false,
                            )
                            close()
                        }
                        drawPath(wedgePath, fillColor)
                        drawPath(wedgePath, strokeColor, style = Stroke(width = strokePx))

                        val rad = Math.toRadians(angles.midDeg.toDouble())
                        val iconCenter = Offset(
                            cx + (rMid * cos(rad)).toFloat(),
                            cy + (rMid * sin(rad)).toFloat(),
                        )
                        translate(
                            left = iconCenter.x - iconSizePx / 2f,
                            top = iconCenter.y - iconSizePx / 2f,
                        ) {
                            drawCynthiaGlyph(
                                icon = sector.icon,
                                tint = iconTint,
                                stroke = glyphStroke,
                                glyphSize = iconBox,
                            )
                        }
                    }
                }

                // 132dp Center Hub
                Column(
                    modifier = Modifier
                        .size(132.dp)
                        .clip(CircleShape)
                        .background(CynthiaPalette.BgCanvas)
                        .border(1.dp, CynthiaPalette.KeylineBorder, CircleShape)
                        .padding(10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                ) {
                    CynthiaEmblemIcon(size = 30.dp)
                    Text(
                        text = activeSector.title,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        color = CynthiaPalette.TextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = activeSector.subtitle,
                        fontSize = 11.sp,
                        color = CynthiaPalette.TextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            Text(
                text = "D-Pad / Stick: Select  •  A / OK: Confirm  •  B / Back: Close",
                fontSize = 13.sp,
                color = CynthiaPalette.TextSecondary,
            )
        }
    }
}
