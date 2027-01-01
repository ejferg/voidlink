package com.voidlink.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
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
import com.voidlink.core.network.HostConnectionRoute
import com.voidlink.core.network.HostWatchdogStatus
import com.voidlink.core.security.CertRotationPrompt
import com.voidlink.uitv.media.VoidLinkCoverImageLoader
import com.voidlink.uitv.state.HubAppUiItem
import com.voidlink.uitv.state.HubHostUiItem
import com.voidlink.uitv.state.VoidLinkTvCallbacks
import com.voidlink.uitv.state.VoidLinkTvUiState
import com.voidlink.uitv.theme.VoidLinkIcon
import com.voidlink.uitv.theme.VoidLinkMonochromeIcon
import com.voidlink.uitv.theme.VoidLinkPalette

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun VoidLinkHubScreen(
    state: VoidLinkTvUiState,
    callbacks: VoidLinkTvCallbacks,
    coverLoader: VoidLinkCoverImageLoader? = null,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(VoidLinkPalette.BgCanvas)
            .padding(horizontal = 48.dp, vertical = 32.dp),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Floating One UI Top Bar
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Surface(
                        shape = RoundedCornerShape(999.dp),
                        colors = SurfaceDefaults.colors(containerColor = VoidLinkPalette.Surface),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            VoidLinkMonochromeIcon(VoidLinkIcon.MONITOR, size = 20.dp, tint = VoidLinkPalette.Accent)
                            Text(
                                text = "VoidLink TV",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.Bold,
                                color = VoidLinkPalette.TextPrimary,
                            )
                        }
                    }

                    // Live Transport / VPN Badge
                    StatusPill(
                        label = state.vpnState.badgeLabel,
                        accentColor = if (state.vpnState.vpnActive) VoidLinkPalette.Accent else VoidLinkPalette.Green,
                    )
                }

                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OneUiPillActionButton(
                        label = "Refresh",
                        icon = VoidLinkIcon.REFRESH,
                        onClick = callbacks.onRefreshHosts,
                    )
                    OneUiPillActionButton(
                        label = "Add Host",
                        icon = VoidLinkIcon.PLUS,
                        primary = true,
                        onClick = callbacks.onAddHost,
                    )
                    OneUiPillActionButton(
                        label = "Settings",
                        icon = VoidLinkIcon.SETTINGS,
                        onClick = callbacks.onOpenSettings,
                    )
                }
            }

            Spacer(modifier = Modifier.height(20.dp))

            // Hosts Row with Direct :47990 LAN / Direct :47990 Tailscale / Bridge Online Badges
            if (state.hosts.isNotEmpty()) {
                LazyRow(
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    items(state.hosts, key = { it.profile.id }) { host ->
                        HostBadgeCard(
                            item = host,
                            selected = host.profile.id == state.selectedHost?.profile?.id,
                            onClick = { callbacks.onSelectHost(host.profile.id) },
                        )
                    }
                }
                Spacer(modifier = Modifier.height(16.dp))
            }

            // Remote Host Watchdog Banner
            val watchdog = state.selectedHost?.watchdogStatus
            if (watchdog is HostWatchdogStatus.BridgeUpVibepolloDown ||
                watchdog is HostWatchdogStatus.HostAsleepOrUnreachable
            ) {
                WatchdogStatusBanner(status = watchdog, onRetry = callbacks.onRefreshHosts)
                Spacer(modifier = Modifier.height(16.dp))
            }

            // 5-Column Gaming Hub Poster Grid
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = state.selectedHost?.profile?.name?.let { "$it • Applications" } ?: "Applications",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = VoidLinkPalette.TextPrimary,
                )
                if (state.statusMessage.isNotBlank()) {
                    Text(
                        text = state.statusMessage,
                        style = MaterialTheme.typography.bodyMedium,
                        color = VoidLinkPalette.TextSecondary,
                    )
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            if (state.apps.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .clip(RoundedCornerShape(20.dp))
                        .background(VoidLinkPalette.Surface),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        VoidLinkMonochromeIcon(VoidLinkIcon.GAMEPAD, size = 36.dp, tint = VoidLinkPalette.TextSecondary)
                        Text(
                            text = "No Gaming PCs or Applications Loaded",
                            style = MaterialTheme.typography.titleMedium,
                            color = VoidLinkPalette.TextPrimary,
                        )
                        Text(
                            text = "Add a LAN or Tailscale (100.x.y.z) Vibepollo host to launch 4K60 HDR10 streams directly on :47990.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = VoidLinkPalette.TextSecondary,
                        )
                    }
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(5),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    contentPadding = PaddingValues(bottom = 24.dp),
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

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun HostBadgeCard(
    item: HubHostUiItem,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val routeColor = when (item.route) {
        HostConnectionRoute.DIRECT_TAILSCALE -> VoidLinkPalette.Accent
        HostConnectionRoute.DIRECT_LAN -> VoidLinkPalette.Green
    }
    Card(
        onClick = onClick,
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = if (selected) VoidLinkPalette.SurfaceHover else VoidLinkPalette.Surface,
            focusedContainerColor = VoidLinkPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(
                BorderStroke(
                    width = if (selected) 1.5.dp else 1.dp,
                    color = if (selected) VoidLinkPalette.Accent else Color.White.copy(alpha = 0.08f),
                )
            ),
            focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing)),
        ),
        scale = CardDefaults.scale(focusedScale = 1.03f),
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = item.profile.name,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = VoidLinkPalette.TextPrimary,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusPill(label = item.route.badgeLabel, accentColor = routeColor)
                if (item.bridgeOnline) {
                    StatusPill(label = "Bridge Online", accentColor = VoidLinkPalette.Green)
                }
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun AppPosterCard(
    item: HubAppUiItem,
    coverLoader: VoidLinkCoverImageLoader?,
    onClick: () -> Unit,
) {
    Card(
        onClick = onClick,
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = VoidLinkPalette.Surface,
            focusedContainerColor = VoidLinkPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(BorderStroke(1.dp, Color.White.copy(alpha = 0.08f))),
            focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing)),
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
                        .background(VoidLinkPalette.SurfaceHover),
                    contentAlignment = Alignment.Center,
                ) {
                    VoidLinkMonochromeIcon(VoidLinkIcon.GAMEPAD, size = 34.dp, tint = VoidLinkPalette.TextSecondary)
                }
            }

            if (item.app.running) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp),
                ) {
                    StatusPill(label = "Running", accentColor = VoidLinkPalette.Green)
                }
            }

            Box(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(VoidLinkPalette.BgCanvas.copy(alpha = 0.90f))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
            ) {
                Text(
                    text = item.app.title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = VoidLinkPalette.TextPrimary,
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
            .background(VoidLinkPalette.Surface)
            .padding(horizontal = 18.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = VoidLinkPalette.TextPrimary,
            )
            Text(
                text = detail,
                style = MaterialTheme.typography.bodySmall,
                color = VoidLinkPalette.TextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(modifier = Modifier.width(12.dp))
        OneUiPillActionButton(label = "Retry", icon = VoidLinkIcon.REFRESH, primary = true, onClick = onRetry)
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
                .background(VoidLinkPalette.Surface)
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                VoidLinkMonochromeIcon(VoidLinkIcon.SHIELD, size = 24.dp, tint = VoidLinkPalette.Danger)
                Text(
                    text = "Host Certificate Changed (${prompt.hostKey})",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = VoidLinkPalette.TextPrimary,
                )
            }
            Text(
                text = "Expected SHA-256: ${prompt.expectedFormattedSha256}",
                fontSize = 12.sp,
                color = VoidLinkPalette.TextSecondary,
            )
            Text(
                text = "Presented SHA-256: ${prompt.presented.formattedSha256}",
                fontSize = 12.sp,
                color = VoidLinkPalette.TextPrimary,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OneUiPillActionButton(label = "Cancel", icon = VoidLinkIcon.CLOSE, onClick = onReject)
                OneUiPillActionButton(label = "Trust New Cert", icon = VoidLinkIcon.SHIELD, primary = true, onClick = onApprove)
            }
        }
    }
}

@Composable
internal fun StatusPill(label: String, accentColor: Color) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(accentColor.copy(alpha = 0.18f))
            .padding(horizontal = 10.dp, vertical = 4.dp),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            color = VoidLinkPalette.TextPrimary,
        )
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
internal fun OneUiPillActionButton(
    label: String,
    icon: VoidLinkIcon,
    primary: Boolean = false,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    val bg = when {
        danger -> VoidLinkPalette.Danger
        primary -> VoidLinkPalette.Accent
        else -> VoidLinkPalette.Surface
    }
    Button(
        onClick = onClick,
        shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
        colors = ButtonDefaults.colors(
            containerColor = bg,
            focusedContainerColor = if (danger) VoidLinkPalette.Danger else VoidLinkPalette.Accent,
            contentColor = VoidLinkPalette.TextPrimary,
            focusedContentColor = Color.White,
        ),
        border = ButtonDefaults.border(
            focusedBorder = Border(BorderStroke(2.dp, VoidLinkPalette.FocusRing)),
        ),
        scale = ButtonDefaults.scale(focusedScale = 1.03f),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            VoidLinkMonochromeIcon(icon, size = 18.dp, tint = Color.White)
            Text(text = label, fontWeight = FontWeight.SemiBold)
        }
    }
}
