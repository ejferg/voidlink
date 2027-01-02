package com.cynthia.uitv.overlay

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.cynthia.uitv.hub.OneUiPillActionButton
import com.cynthia.uitv.state.PcShortcutCatalog
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaMonochromeIcon
import com.cynthia.uitv.theme.CynthiaPalette

private data class ToolboxTile(
    val id: String,
    val title: String,
    val badge: String,
    val icon: CynthiaIcon,
    val active: Boolean = false,
    val danger: Boolean = false,
    val onClick: () -> Unit,
)

/**
 * Centered 4-Column PC Shortcut Toolbox Modal matching `pc-toolbox.js`:
 *  - Row 1 (4 tiles): Session Controls (Instant IDR, Stick Mouse, Telemetry HUD, Disconnect & Quit App)
 *  - Rows 2–3 (8 tiles): Windows & Overlay Shortcuts (WIN, ESC, F11, Task Manager, ALT+F4, WIN+D, Steam, Xbox Game Bar)
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun PcToolboxOverlay(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
) {
    val sessionTiles = listOf(
        ToolboxTile(
            id = "idr",
            title = "Instant IDR",
            badge = "RESYNC",
            icon = CynthiaIcon.ZAP,
            onClick = {
                callbacks.onRequestInstantIdr()
                callbacks.onSelectOverlay(StreamOverlay.NONE)
            },
        ),
        ToolboxTile(
            id = "stick-mouse",
            title = "Stick Mouse",
            badge = if (state.stickMouseEnabled) "ON" else "OFF",
            icon = CynthiaIcon.MOUSE,
            active = state.stickMouseEnabled,
            onClick = {
                callbacks.onToggleStickMouse()
                callbacks.onSelectOverlay(StreamOverlay.NONE)
            },
        ),
        ToolboxTile(
            id = "telemetry-hud",
            title = "Telemetry HUD",
            badge = if (state.telemetryHudEnabled) "ON" else "OFF",
            icon = CynthiaIcon.BAR_CHART,
            active = state.telemetryHudEnabled,
            onClick = callbacks.onToggleTelemetryHud,
        ),
        ToolboxTile(
            id = "quit-app",
            title = "Quit Host App",
            badge = "EXIT",
            icon = CynthiaIcon.POWER,
            danger = true,
            onClick = {
                callbacks.onSelectOverlay(StreamOverlay.NONE)
                callbacks.onQuitHostApp()
            },
        ),
    )

    val shortcutTiles = PcShortcutCatalog.WINDOWS_SHORTCUTS.map { sc ->
        ToolboxTile(
            id = sc.id,
            title = sc.title,
            badge = sc.badge,
            icon = sc.icon,
            danger = sc.danger,
            onClick = {
                callbacks.onSendPcShortcut(sc)
                callbacks.onSelectOverlay(StreamOverlay.NONE)
            },
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.76f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(780.dp)
                .clip(RoundedCornerShape(24.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("PC Toolbox", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = CynthiaPalette.TextPrimary)
                    Text(
                        "${state.activeAppTitle.ifBlank { "Stream" }} • Quick session controls & Windows shortcuts",
                        fontSize = 12.sp,
                        color = CynthiaPalette.TextSecondary,
                    )
                }
                OneUiPillActionButton(
                    label = "Resume",
                    icon = CynthiaIcon.CLOSE,
                    onClick = { callbacks.onSelectOverlay(StreamOverlay.NONE) },
                )
            }

            Text("SESSION CONTROLS", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = CynthiaPalette.Periwinkle)
            FourColumnTileGrid(sessionTiles)

            Spacer(modifier = Modifier.height(4.dp))

            Text("WINDOWS & OVERLAY SHORTCUTS", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = CynthiaPalette.Periwinkle)
            FourColumnTileGrid(shortcutTiles)
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun FourColumnTileGrid(tiles: List<ToolboxTile>) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (rowTiles in tiles.chunked(4)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                for (tile in rowTiles) {
                    val containerColor = when {
                        tile.danger -> CynthiaPalette.DangerBg
                        tile.active -> CynthiaPalette.Accent
                        else -> CynthiaPalette.Surface
                    }
                    Card(
                        onClick = tile.onClick,
                        modifier = Modifier.weight(1f),
                        shape = CardDefaults.shape(RoundedCornerShape(14.dp)),
                        colors = CardDefaults.colors(
                            containerColor = containerColor,
                            focusedContainerColor = if (tile.danger) CynthiaPalette.DangerActive else CynthiaPalette.AccentHover,
                        ),
                        border = CardDefaults.border(
                            border = Border(
                                BorderStroke(
                                    1.dp,
                                    if (tile.danger) CynthiaPalette.DangerBorder else CynthiaPalette.BorderSubtle,
                                )
                            ),
                            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
                        ),
                        glow = CardDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
                        scale = CardDefaults.scale(focusedScale = 1.03f),
                    ) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CynthiaMonochromeIcon(
                                    tile.icon,
                                    size = 20.dp,
                                    tint = if (tile.danger) CynthiaPalette.Danger else CynthiaPalette.TextPrimary,
                                )
                                Text(
                                    text = tile.badge,
                                    fontFamily = CynthiaFonts.Accent,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (tile.danger) CynthiaPalette.Danger else if (tile.active) CynthiaPalette.TextPrimary else CynthiaPalette.Periwinkle,
                                )
                            }
                            Text(
                                text = tile.title,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = CynthiaPalette.TextPrimary,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
    }
}
