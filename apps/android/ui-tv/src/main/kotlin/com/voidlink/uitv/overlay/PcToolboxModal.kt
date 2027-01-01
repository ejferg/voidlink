package com.voidlink.uitv.overlay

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
import com.voidlink.uitv.hub.OneUiPillActionButton
import com.voidlink.uitv.state.PcShortcutCatalog
import com.voidlink.uitv.state.StreamOverlay
import com.voidlink.uitv.state.VoidLinkTvCallbacks
import com.voidlink.uitv.state.VoidLinkTvUiState
import com.voidlink.uitv.theme.VoidLinkIcon
import com.voidlink.uitv.theme.VoidLinkMonochromeIcon
import com.voidlink.uitv.theme.VoidLinkPalette

private data class ToolboxTile(
    val id: String,
    val title: String,
    val badge: String,
    val icon: VoidLinkIcon,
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
    state: VoidLinkTvUiState,
    callbacks: VoidLinkTvCallbacks,
) {
    val sessionTiles = listOf(
        ToolboxTile(
            id = "idr",
            title = "Instant IDR",
            badge = "RESYNC",
            icon = VoidLinkIcon.ZAP,
            onClick = {
                callbacks.onRequestInstantIdr()
                callbacks.onSelectOverlay(StreamOverlay.NONE)
            },
        ),
        ToolboxTile(
            id = "stick-mouse",
            title = "Stick Mouse",
            badge = if (state.stickMouseEnabled) "ON" else "OFF",
            icon = VoidLinkIcon.MOUSE,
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
            icon = VoidLinkIcon.BAR_CHART,
            active = state.telemetryHudEnabled,
            onClick = callbacks.onToggleTelemetryHud,
        ),
        ToolboxTile(
            id = "quit-app",
            title = "Quit Host App",
            badge = "EXIT",
            icon = VoidLinkIcon.POWER,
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
            .background(Color.Black.copy(alpha = 0.70f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(780.dp)
                .clip(RoundedCornerShape(24.dp))
                .background(VoidLinkPalette.BgCanvas.copy(alpha = 0.96f))
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text("PC Toolbox", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = VoidLinkPalette.TextPrimary)
                    Text(
                        "${state.activeAppTitle.ifBlank { "Stream" }} • Quick session controls & Windows shortcuts",
                        fontSize = 12.sp,
                        color = VoidLinkPalette.TextSecondary,
                    )
                }
                OneUiPillActionButton(
                    label = "Resume",
                    icon = VoidLinkIcon.CLOSE,
                    onClick = { callbacks.onSelectOverlay(StreamOverlay.NONE) },
                )
            }

            Text("SESSION CONTROLS", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = VoidLinkPalette.TextSecondary)
            FourColumnTileGrid(sessionTiles)

            Spacer(modifier = Modifier.height(4.dp))

            Text("WINDOWS & OVERLAY SHORTCUTS", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = VoidLinkPalette.TextSecondary)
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
                        tile.danger -> Color(0xFF2A161C)
                        tile.active -> VoidLinkPalette.Accent.copy(alpha = 0.28f)
                        else -> VoidLinkPalette.Surface
                    }
                    Card(
                        onClick = tile.onClick,
                        modifier = Modifier.weight(1f),
                        shape = CardDefaults.shape(RoundedCornerShape(14.dp)),
                        colors = CardDefaults.colors(
                            containerColor = containerColor,
                            focusedContainerColor = if (tile.danger) VoidLinkPalette.Danger else VoidLinkPalette.Accent,
                        ),
                        border = CardDefaults.border(
                            border = Border(BorderStroke(1.dp, Color.White.copy(alpha = 0.08f))),
                            focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing)),
                        ),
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
                                VoidLinkMonochromeIcon(tile.icon, size = 20.dp, tint = Color.White)
                                Text(
                                    text = tile.badge,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = VoidLinkPalette.TextSecondary,
                                )
                            }
                            Text(
                                text = tile.title,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = VoidLinkPalette.TextPrimary,
                                maxLines = 1,
                            )
                        }
                    }
                }
            }
        }
    }
}
