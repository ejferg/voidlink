package com.cynthia.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.cynthia.core.network.HostConnectionRoute
import com.cynthia.core.network.HostWatchdogStatus
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.EditHostModalState
import com.cynthia.uitv.state.HubHostUiItem
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaMonochromeIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.cynthiaAmbientCanvas

/**
 * Consumes all pointer events on modal scrims so background views never receive clicks/taps.
 */
internal fun Modifier.consumeModalBackdropPointer(): Modifier = this.pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent()
            event.changes.forEach { it.consume() }
        }
    }
}

/**
 * Discoverable Host Menu modal opened from the single Host Pill (1 host), `Switch Gaming PC` (`⋯` or `Y`),
 * or gamepad `Y` anywhere on Home.
 *
 * Focus guarantees:
 * - Auto-focuses `Host Settings / Edit Host` on mount.
 * - Explicit `up`/`down` focus chain across `✕ Close` <-> `Edit Host` <-> `Re-Pair` <-> `Wake PC` <-> `Remove Host`
 *   so moving top-to-bottom highlights every single row identically to bottom-to-top.
 */
@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun HostMenuModal(
    host: HubHostUiItem,
    callbacks: CynthiaTvCallbacks,
) {
    val closeRequester = remember { FocusRequester() }
    val editRequester = remember { FocusRequester() }
    val rePairRequester = remember { FocusRequester() }
    val wakeRequester = remember { FocusRequester() }
    val removeRequester = remember { FocusRequester() }

    LaunchedEffect(host.profile.id) {
        runCatching { editRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.82f))
            .consumeModalBackdropPointer()
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    callbacks.onCloseHostMenu()
                    true
                } else {
                    false
                }
            }
            .padding(28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(548.dp)
                .clip(RoundedCornerShape(24.dp))
                .cynthiaAmbientCanvas()
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(24.dp))
                .focusGroup()
                .padding(horizontal = 28.dp, vertical = 26.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 2.dp, end = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(
                                Brush.linearGradient(
                                    colors = listOf(CynthiaPalette.AccentHover, CynthiaPalette.Accent)
                                )
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        CynthiaMonochromeIcon(CynthiaIcon.MONITOR, size = 20.dp, tint = CynthiaPalette.TextPrimary)
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = host.profile.name,
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = CynthiaPalette.TextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = "${host.profile.hostAddress}:${host.profile.vibepolloPort} • ${host.route.badgeLabel}",
                            fontSize = 12.sp,
                            fontFamily = CynthiaFonts.Accent,
                            color = CynthiaPalette.TextSecondary,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Spacer(modifier = Modifier.width(12.dp))
                OneUiPillActionButton(
                    label = "Close",
                    icon = CynthiaIcon.CLOSE,
                    modifier = Modifier
                        .focusRequester(closeRequester)
                        .focusProperties {
                            up = FocusRequester.Cancel
                            down = editRequester
                            left = FocusRequester.Cancel
                            right = FocusRequester.Cancel
                        }
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionDown) {
                                runCatching { editRequester.requestFocus() }
                                true
                            } else {
                                false
                            }
                        },
                    onClick = callbacks.onCloseHostMenu,
                )
            }

            Spacer(modifier = Modifier.height(2.dp))

            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                HostMenuActionRow(
                    title = "Host Settings / Edit Host",
                    subtitle = "Rename PC, update LAN or Tailscale address, set WoL MAC, test connection",
                    icon = CynthiaIcon.SLIDERS,
                    modifier = Modifier
                        .focusRequester(editRequester)
                        .focusProperties {
                            up = closeRequester
                            down = rePairRequester
                            left = FocusRequester.Cancel
                            right = FocusRequester.Cancel
                        }
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionUp) {
                                runCatching { closeRequester.requestFocus() }
                                true
                            } else {
                                false
                            }
                        },
                    onClick = { callbacks.onOpenEditHost(host.profile.id) },
                )
                HostMenuActionRow(
                    title = "Re-Pair / Reset TOFU Cert",
                    subtitle = "Clear pinned SHA-256 fingerprint and re-pair via QR or :47990 login",
                    icon = CynthiaIcon.SHIELD,
                    modifier = Modifier
                        .focusRequester(rePairRequester)
                        .focusProperties {
                            up = editRequester
                            down = wakeRequester
                            left = FocusRequester.Cancel
                            right = FocusRequester.Cancel
                        },
                    onClick = { callbacks.onRePairHost(host.profile.id) },
                )
                HostMenuActionRow(
                    title = "Wake PC",
                    subtitle = if (!host.profile.macAddress.isNullOrBlank()) {
                        "Send Wake-on-LAN magic packet to ${host.profile.macAddress}"
                    } else {
                        "Send Wake-on-LAN packet (configure MAC in Edit Host first)"
                    },
                    icon = CynthiaIcon.POWER,
                    modifier = Modifier
                        .focusRequester(wakeRequester)
                        .focusProperties {
                            up = rePairRequester
                            down = removeRequester
                            left = FocusRequester.Cancel
                            right = FocusRequester.Cancel
                        },
                    onClick = { callbacks.onWakeHost(host.profile.id) },
                )
                HostMenuActionRow(
                    title = "Remove Host",
                    subtitle = "Delete saved host profile, token, and pinned certificate",
                    icon = CynthiaIcon.TRASH,
                    danger = true,
                    modifier = Modifier
                        .focusRequester(removeRequester)
                        .focusProperties {
                            up = wakeRequester
                            down = FocusRequester.Cancel
                            left = FocusRequester.Cancel
                            right = FocusRequester.Cancel
                        },
                    onClick = { callbacks.onDeleteHost(host.profile.id) },
                )
            }
        }
    }
}

/**
 * Isolated-focus **Switch Gaming PC** modal opened when pressing A/OK on the unified Host Pill
 * while multiple gaming PCs are saved.
 *
 * Each saved host row provides two clean horizontal focus stops:
 * 1. Main Host Row (`weight(1f)`): Monitor badge, `Outfit` hostname, `#7C6AE6` `Active` pill on
 *    the current host, status dot + `Space Grotesk` connection subtitle. `A`/`OK` switches host;
 *    `Y` opens `Host Menu` for that specific host.
 * 2. Trailing circular `⋯` button (`DPAD_RIGHT`): lets plain TV remotes without a `Y` button
 *    open `Host Menu` for any saved host (even offline ones).
 *
 * Includes a `+ Add Gaming PC` footer CTA and explicit `up`/`down` links to `✕ Close`.
 */
@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun SwitchHostModal(
    hosts: List<HubHostUiItem>,
    selectedHostId: String?,
    callbacks: CynthiaTvCallbacks,
) {
    val closeRequester = remember { FocusRequester() }
    val rowRequesters = remember(hosts.size) { List(hosts.size) { FocusRequester() } }
    val moreRequesters = remember(hosts.size) { List(hosts.size) { FocusRequester() } }
    val addHostRequester = remember { FocusRequester() }
    val initialIndex = hosts.indexOfFirst { it.profile.id == selectedHostId }.takeIf { it >= 0 } ?: 0

    LaunchedEffect(hosts.size) {
        rowRequesters.getOrNull(initialIndex)?.let { req ->
            runCatching { req.requestFocus() }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.82f))
            .consumeModalBackdropPointer()
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    callbacks.onCloseSwitchHost()
                    true
                } else {
                    false
                }
            }
            .padding(28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(590.dp)
                .clip(RoundedCornerShape(24.dp))
                .cynthiaAmbientCanvas()
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(24.dp))
                .focusGroup()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 28.dp, vertical = 26.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 2.dp, end = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Switch Gaming PC",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = CynthiaPalette.TextPrimary,
                    )
                    Text(
                        text = "Select a PC to switch, or press Right (⋯) / Y for Host Menu",
                        style = MaterialTheme.typography.bodySmall,
                        color = CynthiaPalette.TextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Spacer(modifier = Modifier.width(12.dp))
                val firstRowReq = rowRequesters.firstOrNull() ?: addHostRequester
                OneUiPillActionButton(
                    label = "Close",
                    icon = CynthiaIcon.CLOSE,
                    modifier = Modifier
                        .focusRequester(closeRequester)
                        .focusProperties {
                            up = FocusRequester.Cancel
                            down = firstRowReq
                        }
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionDown) {
                                runCatching { firstRowReq.requestFocus() }
                                true
                            } else {
                                false
                            }
                        },
                    onClick = callbacks.onCloseSwitchHost,
                )
            }

            hosts.forEachIndexed { idx, host ->
                val isSelected = host.profile.id == selectedHostId
                val (dotColor, subtitle) = hostStatusIndicator(host)
                val upRowReq = if (idx == 0) closeRequester else rowRequesters[idx - 1]
                val downRowReq = if (idx < rowRequesters.lastIndex) rowRequesters[idx + 1] else addHostRequester
                val upMoreReq = if (idx == 0) closeRequester else moreRequesters[idx - 1]
                val downMoreReq = if (idx < moreRequesters.lastIndex) moreRequesters[idx + 1] else addHostRequester

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    // (a) Main Host Row
                    Card(
                        onClick = {
                            callbacks.onCloseSwitchHost()
                            callbacks.onSelectHost(host.profile.id)
                        },
                        modifier = Modifier
                            .weight(1f)
                            .focusRequester(rowRequesters[idx])
                            .focusProperties {
                                up = upRowReq
                                down = downRowReq
                                left = FocusRequester.Cancel
                                right = moreRequesters[idx]
                            }
                            .onPreviewKeyEvent { ev ->
                                if (ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                                when {
                                    ev.key == Key.ButtonY -> {
                                        callbacks.onOpenHostMenu(host.profile.id)
                                        true
                                    }

                                    idx == 0 && ev.key == Key.DirectionUp -> {
                                        runCatching { closeRequester.requestFocus() }
                                        true
                                    }

                                    else -> false
                                }
                            },
                        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
                        colors = CardDefaults.colors(
                            containerColor = if (isSelected) CynthiaPalette.SurfaceHover else CynthiaPalette.Surface,
                            focusedContainerColor = CynthiaPalette.SurfaceHover,
                        ),
                        border = CardDefaults.border(
                            border = Border(
                                BorderStroke(
                                    width = if (isSelected) 1.5.dp else 1.dp,
                                    color = if (isSelected) CynthiaPalette.Accent else CynthiaPalette.BorderSubtle,
                                )
                            ),
                            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
                        ),
                        glow = CardDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
                        scale = CardDefaults.scale(focusedScale = 1.02f),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(
                                        if (isSelected) CynthiaPalette.Accent else CynthiaPalette.BgSurfaceDeep
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                CynthiaMonochromeIcon(
                                    icon = CynthiaIcon.MONITOR,
                                    size = 18.dp,
                                    tint = CynthiaPalette.TextPrimary,
                                )
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        text = host.profile.name,
                                        fontFamily = CynthiaFonts.Heading,
                                        fontSize = 15.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = CynthiaPalette.TextPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f, fill = false),
                                    )
                                    if (isSelected) {
                                        Box(
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .background(CynthiaPalette.Accent)
                                                .padding(horizontal = 9.dp, vertical = 2.dp),
                                        ) {
                                            Text(
                                                text = "Active",
                                                fontFamily = CynthiaFonts.Body,
                                                fontSize = 11.sp,
                                                fontWeight = FontWeight.SemiBold,
                                                color = CynthiaPalette.TextPrimary,
                                                maxLines = 1,
                                            )
                                        }
                                    }
                                }
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(7.dp)
                                            .clip(CircleShape)
                                            .background(dotColor),
                                    )
                                    Text(
                                        text = "$subtitle • ${host.profile.hostAddress}",
                                        fontFamily = CynthiaFonts.Accent,
                                        fontSize = 12.sp,
                                        color = CynthiaPalette.TextSecondary,
                                        style = TextStyle(fontFeatureSettings = "tnum"),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                        }
                    }

                    // (b) Trailing ⋯ Host Menu button (for plain TV remotes without a Y button)
                    Button(
                        onClick = { callbacks.onOpenHostMenu(host.profile.id) },
                        modifier = Modifier
                            .size(44.dp)
                            .focusRequester(moreRequesters[idx])
                            .focusProperties {
                                up = upMoreReq
                                down = downMoreReq
                                left = rowRequesters[idx]
                                right = FocusRequester.Cancel
                            }
                            .onPreviewKeyEvent { ev ->
                                if (ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                                when {
                                    ev.key == Key.ButtonY -> {
                                        callbacks.onOpenHostMenu(host.profile.id)
                                        true
                                    }

                                    idx == 0 && ev.key == Key.DirectionUp -> {
                                        runCatching { closeRequester.requestFocus() }
                                        true
                                    }

                                    else -> false
                                }
                            },
                        contentPadding = PaddingValues(0.dp),
                        shape = ButtonDefaults.shape(CircleShape),
                        colors = ButtonDefaults.colors(
                            containerColor = CynthiaPalette.Surface,
                            focusedContainerColor = CynthiaPalette.Accent,
                            contentColor = CynthiaPalette.TextPrimary,
                            focusedContentColor = CynthiaPalette.TextPrimary,
                        ),
                        border = ButtonDefaults.border(
                            border = Border(BorderStroke(1.dp, CynthiaPalette.BorderSubtle)),
                            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
                        ),
                        glow = ButtonDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
                        scale = ButtonDefaults.scale(focusedScale = 1.04f),
                    ) {
                        Box(
                            modifier = Modifier.fillMaxSize(),
                            contentAlignment = Alignment.Center,
                        ) {
                            CynthiaMonochromeIcon(
                                icon = CynthiaIcon.MORE_HORIZONTAL,
                                size = 18.dp,
                                tint = CynthiaPalette.TextPrimary,
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(2.dp))

            // Footer CTA: + Add Gaming PC
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                OneUiPillActionButton(
                    label = "Add Gaming PC",
                    icon = CynthiaIcon.PLUS,
                    primary = true,
                    modifier = Modifier
                        .focusRequester(addHostRequester)
                        .focusProperties {
                            up = rowRequesters.lastOrNull() ?: closeRequester
                            down = FocusRequester.Cancel
                        },
                    onClick = {
                        callbacks.onCloseSwitchHost()
                        callbacks.onAddHost()
                    },
                )
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun HostMenuActionRow(
    title: String,
    subtitle: String,
    icon: CynthiaIcon,
    modifier: Modifier = Modifier,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    Card(
        onClick = onClick,
        modifier = modifier.fillMaxWidth(),
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = if (danger) CynthiaPalette.DangerBg else CynthiaPalette.Surface,
            focusedContainerColor = if (danger) CynthiaPalette.DangerActive else CynthiaPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(
                BorderStroke(
                    1.dp,
                    if (danger) CynthiaPalette.DangerBorder else CynthiaPalette.BorderSubtle,
                )
            ),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        glow = CardDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
        scale = CardDefaults.scale(focusedScale = 1.02f),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            CynthiaMonochromeIcon(
                icon = icon,
                size = 20.dp,
                tint = if (danger) CynthiaPalette.Danger else CynthiaPalette.Periwinkle,
            )
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    fontFamily = CynthiaFonts.Body,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (danger) CynthiaPalette.Danger else CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = subtitle,
                    fontFamily = CynthiaFonts.Body,
                    fontSize = 12.sp,
                    color = CynthiaPalette.TextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * Full Edit Host modal using Two-Stage Press-to-Edit inputs (`TvEditableTextCard`) with strict
 * focus trapping, auto-focus on Display Name, explicit vertical links to `✕ Close`, and generous
 * inner scroll padding so focused pills never clip.
 */
@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun EditHostModal(
    modal: EditHostModalState,
    callbacks: CynthiaTvCallbacks,
) {
    val closeRequester = remember { FocusRequester() }
    val nameRequester = remember { FocusRequester() }
    val addressRequester = remember { FocusRequester() }
    val macRequester = remember { FocusRequester() }

    LaunchedEffect(modal.hostId) {
        runCatching { nameRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f))
            .consumeModalBackdropPointer()
            .onKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    callbacks.onCloseEditHost()
                    true
                } else {
                    false
                }
            }
            .padding(28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(748.dp)
                .clip(RoundedCornerShape(26.dp))
                .cynthiaAmbientCanvas()
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(26.dp))
                .focusGroup()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 30.dp, vertical = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 2.dp, end = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    CynthiaMonochromeIcon(CynthiaIcon.SLIDERS, size = 24.dp, tint = CynthiaPalette.Periwinkle)
                    Column {
                        Text(
                            text = "Edit Host",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = CynthiaPalette.TextPrimary,
                        )
                        Text(
                            text = "Press OK on any field to edit; Back or Done exits back to D-pad navigation",
                            style = MaterialTheme.typography.bodySmall,
                            color = CynthiaPalette.TextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Spacer(modifier = Modifier.width(12.dp))
                OneUiPillActionButton(
                    label = "Close",
                    icon = CynthiaIcon.CLOSE,
                    modifier = Modifier
                        .focusRequester(closeRequester)
                        .focusProperties {
                            up = FocusRequester.Cancel
                            down = nameRequester
                        }
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionDown) {
                                runCatching { nameRequester.requestFocus() }
                                true
                            } else {
                                false
                            }
                        },
                    onClick = callbacks.onCloseEditHost,
                )
            }

            // Two-Stage Press-to-Edit Fields
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                TvEditableTextCard(
                    label = "Display Name",
                    value = modal.displayName,
                    onValueChange = callbacks.onUpdateEditHostName,
                    placeholder = "e.g. ejferg-desktop",
                    modifier = Modifier
                        .weight(1f)
                        .focusRequester(nameRequester)
                        .focusProperties {
                            up = closeRequester
                            down = macRequester
                            right = addressRequester
                        }
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionUp) {
                                runCatching { closeRequester.requestFocus() }
                                true
                            } else {
                                false
                            }
                        },
                )
                TvEditableTextCard(
                    label = "Host IP / Tailscale 100.x.y.z / MagicDNS",
                    value = modal.hostAddress,
                    onValueChange = callbacks.onUpdateEditHostAddress,
                    placeholder = "e.g. 10.0.0.40 or pc.tailnet.ts.net",
                    modifier = Modifier
                        .weight(1.35f)
                        .focusRequester(addressRequester)
                        .focusProperties {
                            up = closeRequester
                            down = macRequester
                            left = nameRequester
                        }
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionUp) {
                                runCatching { closeRequester.requestFocus() }
                                true
                            } else {
                                false
                            }
                        },
                )
            }

            TvEditableTextCard(
                label = "Wake-on-LAN MAC Address (Optional)",
                value = modal.macAddress,
                onValueChange = callbacks.onUpdateEditHostMac,
                placeholder = "AA:BB:CC:DD:EE:FF",
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(macRequester)
                    .focusProperties { up = nameRequester },
            )

            // Pinned TOFU Certificate summary
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CynthiaPalette.Surface)
                    .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(14.dp))
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Pinned TOFU Certificate (:47990)",
                        fontFamily = CynthiaFonts.Body,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = CynthiaPalette.TextPrimary,
                    )
                    Text(
                        text = modal.pinnedCertPreview.ifBlank { "No certificate currently pinned" },
                        fontSize = 11.sp,
                        fontFamily = CynthiaFonts.Accent,
                        color = CynthiaPalette.Periwinkle,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Spacer(modifier = Modifier.width(12.dp))
                OneUiPillActionButton(
                    label = "Reset TOFU Cert",
                    icon = CynthiaIcon.SHIELD,
                    onClick = { callbacks.onResetHostTofuCert(modal.hostId) },
                )
            }

            // Status / Error Banner
            if (modal.errorText.isNotBlank()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(CynthiaPalette.DangerBg)
                        .border(1.dp, CynthiaPalette.DangerBorder, RoundedCornerShape(14.dp))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                ) {
                    Text(
                        text = modal.errorText,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = CynthiaPalette.Danger,
                    )
                }
            } else if (modal.statusText.isNotBlank()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(CynthiaPalette.SurfaceHover)
                        .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(14.dp))
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                ) {
                    Text(
                        text = modal.statusText,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = CynthiaPalette.Periwinkle,
                    )
                }
            }

            // Action Footer
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OneUiPillActionButton(
                    label = "Delete Host",
                    icon = CynthiaIcon.TRASH,
                    danger = true,
                    onClick = { callbacks.onDeleteHost(modal.hostId) },
                )
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OneUiPillActionButton(
                        label = if (modal.isTesting) "Testing…" else "Test Connection",
                        icon = CynthiaIcon.WIFI,
                        onClick = {
                            if (!modal.isTesting && !modal.isBusy) {
                                callbacks.onTestEditHostConnection()
                            }
                        },
                    )
                    OneUiPillActionButton(
                        label = if (modal.isBusy) "Saving…" else "Save",
                        icon = CynthiaIcon.CHECK,
                        primary = true,
                        onClick = {
                            if (!modal.isBusy) {
                                callbacks.onSaveEditHost()
                            }
                        },
                    )
                }
            }
        }
    }
}

internal fun hostStatusIndicator(item: HubHostUiItem): Pair<Color, String> =
    when (item.watchdogStatus) {
        is HostWatchdogStatus.OnlineDirect -> CynthiaPalette.Green to when (item.route) {
            HostConnectionRoute.DIRECT_TAILSCALE -> "Tailscale :${item.profile.vibepolloPort}"
            HostConnectionRoute.DIRECT_LAN -> "Direct :${item.profile.vibepolloPort} LAN"
        }

        is HostWatchdogStatus.BridgeUpVibepolloDown -> CynthiaPalette.Warning to "Bridge Only"
        is HostWatchdogStatus.CertificateRotated -> CynthiaPalette.Warning to "Cert Changed"
        is HostWatchdogStatus.UnpinnedHost -> CynthiaPalette.Warning to "Unpinned Cert"
        is HostWatchdogStatus.HostAsleepOrUnreachable -> CynthiaPalette.OfflineDot to "Offline"
        is HostWatchdogStatus.AuthFailed -> CynthiaPalette.OfflineDot to "Auth Failed"
        null -> CynthiaPalette.Green to when (item.route) {
            HostConnectionRoute.DIRECT_TAILSCALE -> "Tailscale :${item.profile.vibepolloPort}"
            HostConnectionRoute.DIRECT_LAN -> "Direct :${item.profile.vibepolloPort} LAN"
        }
    }
