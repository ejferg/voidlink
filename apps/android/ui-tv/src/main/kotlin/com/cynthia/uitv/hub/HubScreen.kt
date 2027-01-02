package com.cynthia.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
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
import androidx.tv.material3.Surface
import androidx.tv.material3.SurfaceDefaults
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.cynthia.core.network.HostConnectionRoute
import com.cynthia.core.network.HostWatchdogStatus
import com.cynthia.core.security.CertRotationPrompt
import com.cynthia.uitv.media.CynthiaCoverImageLoader
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.HubAppUiItem
import com.cynthia.uitv.state.HubHostUiItem
import com.cynthia.uitv.theme.CynthiaEmblemIcon
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaMonochromeIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.cynthiaAmbientCanvas

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun CynthiaHubScreen(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
    coverLoader: CynthiaCoverImageLoader? = null,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .cynthiaAmbientCanvas()
            .padding(horizontal = 32.dp, vertical = 28.dp),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Floating One UI Top Bar (extra horizontal inset aligns with LazyRow/Grid contentPadding)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        colors = SurfaceDefaults.colors(containerColor = CynthiaPalette.Surface),
                        border = Border(BorderStroke(1.dp, CynthiaPalette.KeylineBorder)),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            CynthiaEmblemIcon(size = 24.dp)
                            Text(
                                text = "Cynthia TV",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = CynthiaPalette.TextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }

                    // Live Transport / VPN Badge
                    StatusPill(
                        label = state.vpnState.badgeLabel,
                        accentColor = if (state.vpnState.vpnActive) CynthiaPalette.Periwinkle else CynthiaPalette.Green,
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OneUiPillActionButton(
                        label = "Refresh",
                        icon = CynthiaIcon.REFRESH,
                        onClick = callbacks.onRefreshHosts,
                    )
                    OneUiPillActionButton(
                        label = "Add Host",
                        icon = CynthiaIcon.PLUS,
                        primary = true,
                        onClick = callbacks.onAddHost,
                    )
                    OneUiPillActionButton(
                        label = "Settings",
                        icon = CynthiaIcon.SETTINGS,
                        onClick = callbacks.onOpenSettings,
                    )
                }
            }

            Spacer(modifier = Modifier.height(8.dp))

            // Compact Split Host Pills Row with generous focus-rollover contentPadding
            if (state.hosts.isNotEmpty()) {
                LazyRow(
                    contentPadding = PaddingValues(top = 14.dp, bottom = 18.dp, start = 16.dp, end = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    items(state.hosts, key = { it.profile.id }) { host ->
                        SplitHostPillCard(
                            item = host,
                            selected = host.profile.id == state.selectedHost?.profile?.id,
                            onSelect = { callbacks.onSelectHost(host.profile.id) },
                            onOpenMenu = { callbacks.onOpenHostMenu(host.profile.id) },
                        )
                    }
                }
            } else {
                Spacer(modifier = Modifier.height(14.dp))
            }

            // Remote Host Watchdog Banner
            val watchdog = state.selectedHost?.watchdogStatus
            if (watchdog is HostWatchdogStatus.BridgeUpVibepolloDown ||
                watchdog is HostWatchdogStatus.HostAsleepOrUnreachable
            ) {
                Box(modifier = Modifier.padding(horizontal = 16.dp)) {
                    WatchdogStatusBanner(status = watchdog, onRetry = callbacks.onRefreshHosts)
                }
                Spacer(modifier = Modifier.height(10.dp))
            }

            // Applications Header (kept directly on Home screen for single-hop console UX)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = state.selectedHost?.profile?.name?.let { "$it • Applications" } ?: "Applications",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (state.statusMessage.isNotBlank()) {
                    Spacer(modifier = Modifier.width(16.dp))
                    Text(
                        text = state.statusMessage,
                        style = MaterialTheme.typography.bodyMedium,
                        color = CynthiaPalette.TextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            if (state.apps.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(top = 14.dp, bottom = 18.dp, start = 16.dp, end = 16.dp)
                        .clip(RoundedCornerShape(20.dp))
                        .background(CynthiaPalette.Surface)
                        .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(20.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        CynthiaMonochromeIcon(CynthiaIcon.GAMEPAD, size = 36.dp, tint = CynthiaPalette.Periwinkle)
                        Text(
                            text = if (state.hosts.isEmpty()) "No Gaming PCs Added" else "No Applications Loaded",
                            style = MaterialTheme.typography.titleMedium,
                            color = CynthiaPalette.TextPrimary,
                        )
                        Text(
                            text = if (state.hosts.isEmpty()) {
                                "Add a LAN or Tailscale (100.x.y.z) Vibepollo host to launch 4K60 HDR10 streams directly on :47990."
                            } else {
                                "Select Refresh to reload applications from ${state.selectedHost?.profile?.name ?: "your host"}."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = CynthiaPalette.TextSecondary,
                        )
                        Spacer(modifier = Modifier.height(6.dp))
                        if (state.hosts.isEmpty()) {
                            OneUiPillActionButton(
                                label = "Add Your First Host",
                                icon = CynthiaIcon.PLUS,
                                primary = true,
                                onClick = callbacks.onAddHost,
                            )
                        } else {
                            OneUiPillActionButton(
                                label = "Refresh Applications",
                                icon = CynthiaIcon.REFRESH,
                                primary = true,
                                onClick = callbacks.onRefreshHosts,
                            )
                        }
                    }
                }
            } else {
                // 5-Column Gaming Hub Poster Grid with top/edge contentPadding so 1.03x focus scale never clips
                LazyVerticalGrid(
                    columns = GridCells.Fixed(5),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    contentPadding = PaddingValues(top = 14.dp, bottom = 18.dp, start = 16.dp, end = 16.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(state.apps, key = { it.app.id }) { appItem ->
                        AppPosterCard(
                            item = appItem,
                            coverLoader = coverLoader,
                            onClick = { callbacks.onLaunchApp(appItem.app) },
                        )
                    }
                }
            }
        }

        // Discoverable Host Menu Modal (⋯ button or gamepad Y shortcut)
        state.hostMenuTarget?.let { targetHost ->
            HostMenuModal(
                host = targetHost,
                callbacks = callbacks,
            )
        }

        // Full Edit Host Modal (Two-Stage Press-to-Edit inputs)
        if (state.editHostModal.visible) {
            EditHostModal(
                modal = state.editHostModal,
                callbacks = callbacks,
            )
        }

        // Add Host / Scan LAN / QR-PIN Pairing Modal
        if (state.addHostModal.visible) {
            AddHostModal(
                modal = state.addHostModal,
                callbacks = callbacks,
            )
        }

        // Active Session Conflict Modal (409 -> Force Quit & Launch)
        state.sessionConflict?.let { conflict ->
            SessionConflictModal(
                appTitle = conflict.app.title,
                serverError = conflict.serverError,
                onForceLaunch = callbacks.onForceLaunchConflict,
                onCancel = callbacks.onDismissConflict,
            )
        }

        // Explicit TOFU Certificate Rotation Re-Trust Dialog (never silently accepted)
        state.pendingCertRotation?.let { prompt ->
            CertRotationModal(
                prompt = prompt,
                onApprove = { callbacks.onApproveCertRotation(prompt) },
                onReject = { callbacks.onRejectCertRotation(prompt.hostKey) },
            )
        }
    }
}

/**
 * Compact horizontal split host pill inspired by `@cynthia/client-ui` Gaming PCs card:
 * - Left focusable zone: `36.dp` rounded-square Monitor icon badge + bold hostname (`maxLines = 1`)
 *   + status dot (`#2FD070` online, amber bridge-only, grey offline) with compact route subtitle.
 * - Right focusable zone: circular `⋯` (`More` / Host Menu) button (plus gamepad `Y` shortcut).
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun SplitHostPillCard(
    item: HubHostUiItem,
    selected: Boolean,
    onSelect: () -> Unit,
    onOpenMenu: () -> Unit,
) {
    val (dotColor, subtitle) = when (item.watchdogStatus) {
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

    val containerBorderColor = if (selected) CynthiaPalette.Accent else CynthiaPalette.KeylineBorder
    val containerBorderWidth = if (selected) 1.5.dp else 1.dp

    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(18.dp))
            .background(if (selected) CynthiaPalette.SurfaceHover else CynthiaPalette.Surface)
            .border(containerBorderWidth, containerBorderColor, RoundedCornerShape(18.dp))
            .padding(horizontal = 6.dp, vertical = 6.dp)
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown && ev.key == Key.ButtonY) {
                    onOpenMenu()
                    true
                } else {
                    false
                }
            },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // Left focusable host selection zone
        Card(
            onClick = onSelect,
            shape = CardDefaults.shape(RoundedCornerShape(13.dp)),
            colors = CardDefaults.colors(
                containerColor = Color.Transparent,
                focusedContainerColor = CynthiaPalette.SurfaceHover,
            ),
            border = CardDefaults.border(
                border = Border.None,
                focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
            ),
            scale = CardDefaults.scale(focusedScale = 1.03f),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(36.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(
                            if (selected) {
                                Brush.linearGradient(
                                    colors = listOf(CynthiaPalette.AccentHover, CynthiaPalette.Accent)
                                )
                            } else {
                                Brush.linearGradient(
                                    colors = listOf(Color(0xFF212A56), CynthiaPalette.Surface)
                                )
                            }
                        )
                        .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(10.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    CynthiaMonochromeIcon(
                        icon = CynthiaIcon.MONITOR,
                        size = 18.dp,
                        tint = if (selected) CynthiaPalette.TextPrimary else CynthiaPalette.Periwinkle,
                    )
                }

                Column(
                    modifier = Modifier.widthIn(min = 120.dp, max = 210.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = item.profile.name,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = CynthiaPalette.TextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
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
                            text = subtitle,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = CynthiaPalette.TextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }

        // Right focusable circular ⋯ Host Menu button
        Button(
            onClick = onOpenMenu,
            modifier = Modifier.size(38.dp),
            contentPadding = PaddingValues(0.dp),
            shape = ButtonDefaults.shape(CircleShape),
            colors = ButtonDefaults.colors(
                containerColor = CynthiaPalette.BgSurfaceDeep,
                focusedContainerColor = CynthiaPalette.Accent,
                contentColor = CynthiaPalette.TextSecondary,
                focusedContentColor = CynthiaPalette.TextPrimary,
            ),
            border = ButtonDefaults.border(
                border = Border(BorderStroke(1.dp, CynthiaPalette.KeylineBorder)),
                focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
            ),
            scale = ButtonDefaults.scale(focusedScale = 1.05f),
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

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun SessionConflictModal(
    appTitle: String,
    serverError: String,
    onForceLaunch: () -> Unit,
    onCancel: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(580.dp)
                .clip(RoundedCornerShape(24.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(24.dp))
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "Active Session Conflict",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = CynthiaPalette.TextPrimary,
            )
            Text(
                text = "Another streaming session is active on this host. Close it to launch $appTitle?",
                style = MaterialTheme.typography.bodyMedium,
                color = CynthiaPalette.TextSecondary,
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CynthiaPalette.DangerBg)
                    .border(1.dp, CynthiaPalette.DangerBorder, RoundedCornerShape(14.dp))
                    .padding(14.dp),
            ) {
                Text(
                    text = serverError,
                    fontSize = 12.sp,
                    color = CynthiaPalette.Danger,
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OneUiPillActionButton(label = "Cancel", icon = CynthiaIcon.CLOSE, onClick = onCancel)
                    OneUiPillActionButton(
                        label = "Force Quit & Launch",
                        icon = CynthiaIcon.POWER,
                        danger = true,
                        onClick = onForceLaunch,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun AppPosterCard(
    item: HubAppUiItem,
    coverLoader: CynthiaCoverImageLoader?,
    onClick: () -> Unit,
) {
    Card(
        onClick = onClick,
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = CynthiaPalette.Surface,
            focusedContainerColor = CynthiaPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(BorderStroke(1.dp, CynthiaPalette.KeylineBorder)),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        scale = CardDefaults.scale(focusedScale = 1.03f),
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(0.72f),
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            if (!item.coverUrl.isNullOrBlank() && coverLoader != null) {
                AsyncImage(
                    model = coverLoader.buildPosterRequest(item.coverUrl),
                    imageLoader = coverLoader.imageLoader,
                    contentDescription = item.app.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.linearGradient(
                                colors = listOf(
                                    Color(0xFF312A6E),
                                    Color(0xFF192044),
                                    CynthiaPalette.BgCanvas,
                                )
                            )
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    CynthiaMonochromeIcon(CynthiaIcon.GAMEPAD, size = 34.dp, tint = CynthiaPalette.Periwinkle)
                }
            }

            if (item.app.running) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp),
                ) {
                    StatusPill(label = "Running", accentColor = CynthiaPalette.Green)
                }
            }

            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(CynthiaPalette.BgCanvas.copy(alpha = 0.90f))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
            ) {
                Text(
                    text = item.app.title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun WatchdogStatusBanner(
    status: HostWatchdogStatus,
    onRetry: () -> Unit,
) {
    val title = when (status) {
        is HostWatchdogStatus.BridgeUpVibepolloDown -> "Bridge Online — Waiting for Vibepollo (:47990)"
        else -> "Host Asleep or Unreachable (Wake-on-LAN Candidate)"
    }
    val detail = when (status) {
        is HostWatchdogStatus.BridgeUpVibepolloDown -> status.reason
        is HostWatchdogStatus.HostAsleepOrUnreachable -> status.detail
        else -> ""
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.Warning.copy(alpha = 0.35f), RoundedCornerShape(16.dp))
            .padding(horizontal = 18.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = CynthiaPalette.TextPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = detail,
                style = MaterialTheme.typography.bodySmall,
                color = CynthiaPalette.TextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(modifier = Modifier.width(12.dp))
        OneUiPillActionButton(label = "Retry", icon = CynthiaIcon.REFRESH, primary = true, onClick = onRetry)
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun CertRotationModal(
    prompt: CertRotationPrompt,
    onApprove: () -> Unit,
    onReject: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.84f)),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(560.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(22.dp))
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                CynthiaMonochromeIcon(CynthiaIcon.SHIELD, size = 24.dp, tint = CynthiaPalette.Danger)
                Text(
                    text = "Host Certificate Changed (${prompt.hostKey})",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = CynthiaPalette.TextPrimary,
                )
            }
            Text(
                text = "Expected SHA-256: ${prompt.expectedFormattedSha256}",
                fontSize = 12.sp,
                color = CynthiaPalette.TextSecondary,
            )
            Text(
                text = "Presented SHA-256: ${prompt.presented.formattedSha256}",
                fontSize = 12.sp,
                color = CynthiaPalette.TextPrimary,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OneUiPillActionButton(label = "Cancel", icon = CynthiaIcon.CLOSE, onClick = onReject)
                OneUiPillActionButton(label = "Trust New Cert", icon = CynthiaIcon.SHIELD, primary = true, onClick = onApprove)
            }
        }
    }
}

@Composable
internal fun StatusPill(label: String, accentColor: Color) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(accentColor.copy(alpha = 0.16f))
            .border(1.dp, accentColor.copy(alpha = 0.28f), RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 4.dp),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = CynthiaPalette.TextPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
internal fun OneUiPillActionButton(
    label: String,
    icon: CynthiaIcon,
    primary: Boolean = false,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    val bg = when {
        danger -> CynthiaPalette.DangerBg
        primary -> CynthiaPalette.Accent
        else -> CynthiaPalette.Surface
    }
    val fg = if (danger) CynthiaPalette.Danger else CynthiaPalette.TextPrimary
    val unfocusedBorder = when {
        danger -> Border(BorderStroke(1.dp, CynthiaPalette.DangerBorder))
        primary -> Border(BorderStroke(1.dp, CynthiaPalette.AccentHover.copy(alpha = 0.45f)))
        else -> Border(BorderStroke(1.dp, CynthiaPalette.KeylineBorder))
    }
    Button(
        onClick = onClick,
        shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
        colors = ButtonDefaults.colors(
            containerColor = bg,
            focusedContainerColor = if (danger) CynthiaPalette.DangerActive else CynthiaPalette.AccentHover,
            contentColor = fg,
            focusedContentColor = CynthiaPalette.TextPrimary,
        ),
        border = ButtonDefaults.border(
            border = unfocusedBorder,
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        scale = ButtonDefaults.scale(focusedScale = 1.03f),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CynthiaMonochromeIcon(icon, size = 18.dp, tint = CynthiaPalette.TextPrimary)
            Text(
                text = label,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
