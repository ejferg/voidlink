package com.cynthia.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.EditHostModalState
import com.cynthia.uitv.state.HubHostUiItem
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaMonochromeIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.cynthiaAmbientCanvas

/**
 * Discoverable Host Menu modal opened from the split host pill's `⋯` button or gamepad `Y` key.
 * Provides quick access to Edit Host, Re-Pair / Reset TOFU Cert, Wake PC (WoL), and Remove Host.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun HostMenuModal(
    host: HubHostUiItem,
    callbacks: CynthiaTvCallbacks,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.82f))
            .padding(28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(520.dp)
                .clip(RoundedCornerShape(24.dp))
                .cynthiaAmbientCanvas()
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(24.dp))
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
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
                            fontFamily = FontFamily.Monospace,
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
                    onClick = callbacks.onCloseHostMenu,
                )
            }

            Spacer(modifier = Modifier.height(2.dp))

            HostMenuActionRow(
                title = "Host Settings / Edit Host",
                subtitle = "Rename PC, update LAN or Tailscale address, set WoL MAC, test connection",
                icon = CynthiaIcon.SLIDERS,
                onClick = { callbacks.onOpenEditHost(host.profile.id) },
            )
            HostMenuActionRow(
                title = "Re-Pair / Reset TOFU Cert",
                subtitle = "Clear pinned SHA-256 fingerprint and re-pair via QR or :47990 login",
                icon = CynthiaIcon.SHIELD,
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
                onClick = { callbacks.onWakeHost(host.profile.id) },
            )
            HostMenuActionRow(
                title = "Remove Host",
                subtitle = "Delete saved host profile, token, and pinned certificate",
                icon = CynthiaIcon.TRASH,
                danger = true,
                onClick = { callbacks.onDeleteHost(host.profile.id) },
            )
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun HostMenuActionRow(
    title: String,
    subtitle: String,
    icon: CynthiaIcon,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    Card(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = if (danger) CynthiaPalette.DangerBg else CynthiaPalette.Surface,
            focusedContainerColor = if (danger) CynthiaPalette.DangerActive else CynthiaPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(
                BorderStroke(
                    1.dp,
                    if (danger) CynthiaPalette.DangerBorder else CynthiaPalette.KeylineBorder,
                )
            ),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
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
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = if (danger) CynthiaPalette.Danger else CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = subtitle,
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
 * Full Edit Host modal using Two-Stage Press-to-Edit inputs (`TvEditableTextCard`) so gamepads
 * navigate cleanly across Display Name, Host Address, MAC Address, Test Connection, Reset TOFU Cert,
 * Delete Host, and Save Changes without text-caret focus traps.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun EditHostModal(
    modal: EditHostModalState,
    callbacks: CynthiaTvCallbacks,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f))
            .padding(28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(740.dp)
                .clip(RoundedCornerShape(26.dp))
                .cynthiaAmbientCanvas()
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(26.dp))
                .padding(26.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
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
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                        )
                    }
                }
                OneUiPillActionButton(
                    label = "Close",
                    icon = CynthiaIcon.CLOSE,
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
                    modifier = Modifier.weight(1f),
                )
                TvEditableTextCard(
                    label = "Host IP / Tailscale 100.x.y.z / MagicDNS",
                    value = modal.hostAddress,
                    onValueChange = callbacks.onUpdateEditHostAddress,
                    placeholder = "e.g. 10.0.0.40 or pc.tailnet.ts.net",
                    modifier = Modifier.weight(1.35f),
                )
            }

            TvEditableTextCard(
                label = "Wake-on-LAN MAC Address (Optional)",
                value = modal.macAddress,
                onValueChange = callbacks.onUpdateEditHostMac,
                placeholder = "AA:BB:CC:DD:EE:FF",
                modifier = Modifier.fillMaxWidth(),
            )

            // Pinned TOFU Certificate summary
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CynthiaPalette.Surface)
                    .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Pinned TOFU Certificate (:47990)",
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = CynthiaPalette.TextPrimary,
                    )
                    Text(
                        text = modal.pinnedCertPreview.ifBlank { "No certificate currently pinned" },
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        color = CynthiaPalette.Periwinkle,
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
                        .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(14.dp))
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
