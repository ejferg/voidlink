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
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontFamily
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
import coil3.compose.AsyncImage
import com.cynthia.core.api.RemoteApp
import com.cynthia.core.network.HostWatchdogStatus
import com.cynthia.core.security.CertRotationPrompt
import com.cynthia.uitv.media.CynthiaCoverImageLoader
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.HubAppUiItem
import com.cynthia.uitv.state.HubHostUiItem
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaMonochromeIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.cynthiaAmbientCanvas

private enum class ModalOpener {
    NONE,
    HOST_PILL,
    HOST_MORE,
    ADD_HOST_BTN,
    REFRESH_BTN,
}

@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun CynthiaHubScreen(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
    coverLoader: CynthiaCoverImageLoader? = null,
) {
    val hasActiveModal = state.hasActiveHubModal
    var homeFocusZone by remember { mutableStateOf(HomeFocusZone.HEADER_OR_HOST) }
    var focusedApp by remember { mutableStateOf<RemoteApp?>(null) }
    var lastOpener by remember { mutableStateOf(ModalOpener.NONE) }
    var wasModalOpen by remember { mutableStateOf(false) }

    val hostPillRequester = remember { FocusRequester() }
    val hostMoreRequester = remember { FocusRequester() }
    val addHostRequester = remember { FocusRequester() }
    val refreshRequester = remember { FocusRequester() }

    // Restore focus cleanly to the opener control when any modal dismisses.
    LaunchedEffect(hasActiveModal) {
        if (wasModalOpen && !hasActiveModal) {
            val target = when (lastOpener) {
                ModalOpener.HOST_PILL -> hostPillRequester
                ModalOpener.HOST_MORE -> hostMoreRequester
                ModalOpener.ADD_HOST_BTN -> addHostRequester
                ModalOpener.REFRESH_BTN -> refreshRequester
                ModalOpener.NONE -> if (state.selectedHost != null) hostPillRequester else addHostRequester
            }
            runCatching { target.requestFocus() }
            lastOpener = ModalOpener.NONE
        }
        wasModalOpen = hasActiveModal
    }

    val contextualHints = remember(
        state.screen,
        state.hasActiveHubModal,
        state.addHostModal.visible,
        state.hasRunningApp,
        state.selectedHost?.profile?.id,
        homeFocusZone,
        focusedApp?.id,
        focusedApp?.running,
    ) {
        ContextualHintResolver.resolve(
            state = state,
            homeFocusZone = homeFocusZone,
            focusedApp = focusedApp,
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .cynthiaAmbientCanvas()
            .onPreviewKeyEvent { ev ->
                if (hasActiveModal || ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (ev.key) {
                    Key.ButtonY -> {
                        val hostId = state.selectedHost?.profile?.id ?: return@onPreviewKeyEvent false
                        lastOpener = if (homeFocusZone == HomeFocusZone.HEADER_OR_HOST) {
                            ModalOpener.HOST_MORE
                        } else {
                            ModalOpener.HOST_PILL
                        }
                        callbacks.onOpenHostMenu(hostId)
                        true
                    }

                    Key.ButtonX -> {
                        if (homeFocusZone == HomeFocusZone.APP_TILE && state.hasRunningApp) {
                            callbacks.onQuitRunningHostAppFromHub()
                        } else {
                            callbacks.onRefreshHosts()
                        }
                        true
                    }

                    else -> false
                }
            },
    ) {
        // Background Home content — completely excluded from 2D D-pad focus search while any modal is open!
        Column(
            modifier = Modifier
                .fillMaxSize()
                .focusProperties {
                    canFocus = !hasActiveModal
                    if (hasActiveModal) {
                        enter = { FocusRequester.Cancel }
                    }
                }
                .padding(start = 32.dp, end = 32.dp, top = 24.dp, bottom = 20.dp),
        ) {
            // Streamlined Single-Row Top Header Bar:
            // Top-Left: Primary Host Switcher Pill + Adjacent Standalone ⋯ Button
            // Top-Right: Refresh, Add Host, Settings
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    val activeHost = state.selectedHost
                    if (activeHost != null) {
                        PrimaryHostSwitcherPill(
                            item = activeHost,
                            hasMultipleHosts = state.hosts.size > 1,
                            modifier = Modifier
                                .focusRequester(hostPillRequester)
                                .onFocusChanged {
                                    if (it.isFocused) {
                                        homeFocusZone = HomeFocusZone.HEADER_OR_HOST
                                        focusedApp = null
                                    }
                                },
                            onClick = {
                                lastOpener = ModalOpener.HOST_PILL
                                if (state.hosts.size > 1) {
                                    callbacks.onOpenSwitchHost()
                                } else {
                                    callbacks.onOpenHostMenu(activeHost.profile.id)
                                }
                            },
                        )

                        StandaloneHostMoreButton(
                            modifier = Modifier
                                .focusRequester(hostMoreRequester)
                                .onFocusChanged {
                                    if (it.isFocused) {
                                        homeFocusZone = HomeFocusZone.HEADER_OR_HOST
                                        focusedApp = null
                                    }
                                },
                            onClick = {
                                lastOpener = ModalOpener.HOST_MORE
                                callbacks.onOpenHostMenu(activeHost.profile.id)
                            },
                        )
                    } else {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(16.dp))
                                .background(CynthiaPalette.Surface)
                                .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(16.dp))
                                .padding(horizontal = 14.dp, vertical = 10.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                CynthiaMonochromeIcon(CynthiaIcon.MONITOR, size = 18.dp, tint = CynthiaPalette.Periwinkle)
                                Text(
                                    text = "No Gaming PCs",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = CynthiaPalette.TextSecondary,
                                )
                            }
                        }
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OneUiPillActionButton(
                        label = "Refresh",
                        icon = CynthiaIcon.REFRESH,
                        modifier = Modifier
                            .focusRequester(refreshRequester)
                            .onFocusChanged {
                                if (it.isFocused) {
                                    homeFocusZone = HomeFocusZone.HEADER_OR_HOST
                                    focusedApp = null
                                }
                            },
                        onClick = callbacks.onRefreshHosts,
                    )
                    OneUiPillActionButton(
                        label = "Add Host",
                        icon = CynthiaIcon.PLUS,
                        primary = true,
                        modifier = Modifier
                            .focusRequester(addHostRequester)
                            .onFocusChanged {
                                if (it.isFocused) {
                                    homeFocusZone = HomeFocusZone.HEADER_OR_HOST
                                    focusedApp = null
                                }
                            },
                        onClick = {
                            lastOpener = ModalOpener.ADD_HOST_BTN
                            callbacks.onAddHost()
                        },
                    )
                    OneUiPillActionButton(
                        label = "Settings",
                        icon = CynthiaIcon.SETTINGS,
                        modifier = Modifier.onFocusChanged {
                            if (it.isFocused) {
                                homeFocusZone = HomeFocusZone.HEADER_OR_HOST
                                focusedApp = null
                            }
                        },
                        onClick = callbacks.onOpenSettings,
                    )
                }
            }

            Spacer(modifier = Modifier.height(14.dp))

            // Remote Host Watchdog Banner (shown only when Bridge is up / host unreachable)
            val watchdog = state.selectedHost?.watchdogStatus
            if (watchdog is HostWatchdogStatus.BridgeUpVibepolloDown ||
                watchdog is HostWatchdogStatus.HostAsleepOrUnreachable
            ) {
                Box(modifier = Modifier.padding(horizontal = 16.dp)) {
                    WatchdogStatusBanner(status = watchdog, onRetry = callbacks.onRefreshHosts)
                }
                Spacer(modifier = Modifier.height(10.dp))
            }

            // Applications Section Header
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
                        .padding(top = 14.dp, bottom = 54.dp, start = 16.dp, end = 16.dp)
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
                                onClick = {
                                    lastOpener = ModalOpener.ADD_HOST_BTN
                                    callbacks.onAddHost()
                                },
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
                // Extra bottom padding leaves clean breathing room above the bottom-right contextual action pill.
                LazyVerticalGrid(
                    columns = GridCells.Fixed(5),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    contentPadding = PaddingValues(top = 14.dp, bottom = 64.dp, start = 16.dp, end = 16.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(state.apps, key = { it.app.id }) { appItem ->
                        AppPosterCard(
                            item = appItem,
                            coverLoader = coverLoader,
                            onFocused = {
                                homeFocusZone = HomeFocusZone.APP_TILE
                                focusedApp = appItem.app
                            },
                            onClick = { callbacks.onLaunchApp(appItem.app) },
                        )
                    }
                }
            }
        }

        // Modal overlays (strictly focus-trapped above the disabled background tree)
        if (state.switchHostModalOpen && state.hosts.isNotEmpty()) {
            SwitchHostModal(
                hosts = state.hosts,
                selectedHostId = state.selectedHost?.profile?.id,
                callbacks = callbacks,
            )
        }

        state.hostMenuTarget?.let { targetHost ->
            HostMenuModal(
                host = targetHost,
                callbacks = callbacks,
            )
        }

        if (state.editHostModal.visible) {
            EditHostModal(
                modal = state.editHostModal,
                callbacks = callbacks,
            )
        }

        if (state.addHostModal.visible) {
            AddHostModal(
                modal = state.addHostModal,
                callbacks = callbacks,
            )
        }

        state.sessionConflict?.let { conflict ->
            SessionConflictModal(
                appTitle = conflict.app.title,
                serverError = conflict.serverError,
                onForceLaunch = callbacks.onForceLaunchConflict,
                onCancel = callbacks.onDismissConflict,
            )
        }

        state.pendingCertRotation?.let { prompt ->
            CertRotationModal(
                prompt = prompt,
                onApprove = { callbacks.onApproveCertRotation(prompt) },
                onReject = { callbacks.onRejectCertRotation(prompt.hostKey) },
            )
        }

        // Persistent Bottom-Right Contextual Action Pill Bar (rendered ABOVE modal scrims for crisp readability)
        ContextualActionPillBar(
            hints = contextualHints,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 36.dp, bottom = 20.dp),
        )
    }
}

/**
 * Single-border Primary Host Switcher Pill for the top-left of the Home header:
 * - `1.dp` subtle keyline border when unfocused, single crisp `2.dp` white focus border on the whole pill when focused.
 * - `36.dp` Monitor icon badge + bold hostname (+ subtle `▾` chevron if >1 host saved) + status dot & connection subtitle.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun PrimaryHostSwitcherPill(
    item: HubHostUiItem,
    hasMultipleHosts: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val (dotColor, subtitle) = hostStatusIndicator(item)

    Card(
        onClick = onClick,
        modifier = modifier,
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
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(
                        Brush.linearGradient(
                            colors = listOf(CynthiaPalette.AccentHover, CynthiaPalette.Accent)
                        )
                    ),
                contentAlignment = Alignment.Center,
            ) {
                CynthiaMonochromeIcon(
                    icon = CynthiaIcon.MONITOR,
                    size = 18.dp,
                    tint = CynthiaPalette.TextPrimary,
                )
            }

            Column(
                modifier = Modifier.widthIn(min = 124.dp, max = 220.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = item.profile.name,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = CynthiaPalette.TextPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (hasMultipleHosts) {
                        CynthiaMonochromeIcon(
                            icon = CynthiaIcon.CHEVRON_DOWN,
                            size = 14.dp,
                            tint = CynthiaPalette.TextSecondary,
                        )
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
}

/**
 * Standalone circular `⋯` Host Menu button positioned adjacent to the Primary Host Pill.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun StandaloneHostMoreButton(
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Button(
        onClick = onClick,
        modifier = modifier.size(44.dp),
        contentPadding = PaddingValues(0.dp),
        shape = ButtonDefaults.shape(CircleShape),
        colors = ButtonDefaults.colors(
            containerColor = CynthiaPalette.Surface,
            focusedContainerColor = CynthiaPalette.Accent,
            contentColor = CynthiaPalette.TextPrimary,
            focusedContentColor = CynthiaPalette.TextPrimary,
        ),
        border = ButtonDefaults.border(
            border = Border(BorderStroke(1.dp, CynthiaPalette.KeylineBorder)),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        scale = ButtonDefaults.scale(focusedScale = 1.04f),
    ) {
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.Center,
        ) {
            CynthiaMonochromeIcon(
                icon = CynthiaIcon.MORE_HORIZONTAL,
                size = 20.dp,
                tint = CynthiaPalette.TextPrimary,
            )
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun SessionConflictModal(
    appTitle: String,
    serverError: String,
    onForceLaunch: () -> Unit,
    onCancel: () -> Unit,
) {
    val forceRequester = remember { FocusRequester() }
    LaunchedEffect(appTitle) {
        runCatching { forceRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f))
            .consumeModalBackdropPointer()
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    onCancel()
                    true
                } else {
                    false
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(580.dp)
                .clip(RoundedCornerShape(24.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(24.dp))
                .focusGroup()
                .focusProperties { exit = { FocusRequester.Cancel } }
                .padding(26.dp),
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
                        modifier = Modifier.focusRequester(forceRequester),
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
    onFocused: () -> Unit,
    onClick: () -> Unit,
) {
    val capTag = item.footerCapabilityTag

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
            .aspectRatio(0.72f)
            .onFocusChanged { if (it.isFocused) onFocused() },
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
                val fallbackIcon = when {
                    item.app.remoteSession.equals("input", ignoreCase = true) -> CynthiaIcon.MOUSE
                    item.app.remoteSession.equals("monitor", ignoreCase = true) || item.app.virtualDisplay -> CynthiaIcon.MONITOR
                    item.app.title.contains("desktop", ignoreCase = true) -> CynthiaIcon.MONITOR
                    else -> CynthiaIcon.GAMEPAD
                }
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
                    CynthiaMonochromeIcon(fallbackIcon, size = 34.dp, tint = CynthiaPalette.Periwinkle)
                }
            }

            if (item.app.running) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp),
                ) {
                    StatusPill(
                        label = "Running",
                        accentColor = CynthiaPalette.Green,
                        showDot = true,
                    )
                }
            }

            // Footer matching packages/client-ui `.app-card-footer` with title + uppercase capability tag
            Row(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(CynthiaPalette.BgSurfaceDeep.copy(alpha = 0.94f))
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = item.app.title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (!capTag.isNullOrBlank()) {
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = capTag,
                        fontSize = 10.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.6.sp,
                        color = if (item.app.running && capTag == "RESUME") {
                            CynthiaPalette.OnlineText
                        } else {
                            CynthiaPalette.Periwinkle
                        },
                        maxLines = 1,
                    )
                }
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

@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun CertRotationModal(
    prompt: CertRotationPrompt,
    onApprove: () -> Unit,
    onReject: () -> Unit,
) {
    val trustRequester = remember { FocusRequester() }
    LaunchedEffect(prompt.hostKey) {
        runCatching { trustRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.84f))
            .consumeModalBackdropPointer()
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    onReject()
                    true
                } else {
                    false
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(560.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(22.dp))
                .focusGroup()
                .focusProperties { exit = { FocusRequester.Cancel } }
                .padding(26.dp),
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
                OneUiPillActionButton(
                    label = "Trust New Cert",
                    icon = CynthiaIcon.SHIELD,
                    primary = true,
                    modifier = Modifier.focusRequester(trustRequester),
                    onClick = onApprove,
                )
            }
        }
    }
}

@Composable
internal fun StatusPill(
    label: String,
    accentColor: Color,
    showDot: Boolean = false,
) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(accentColor.copy(alpha = 0.20f))
            .border(1.dp, accentColor.copy(alpha = 0.36f), RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (showDot) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(accentColor),
            )
        }
        Text(
            text = label,
            fontSize = 11.sp,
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
    modifier: Modifier = Modifier,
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
        modifier = modifier,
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
