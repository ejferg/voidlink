package com.cynthia.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.cynthia.core.network.QrCodeMatrix
import com.cynthia.uitv.state.AddHostModalState
import com.cynthia.uitv.state.AddHostMode
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.QrPairingSessionUi
import com.cynthia.uitv.theme.CynthiaEmblemIcon
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.cynthiaAmbientCanvas

/**
 * 10-foot Cynthia-themed Add Host, LAN Scan, and RFC 8628 QR / 4-Digit PIN Pairing Modal.
 * - Strict modal focus trap (`focusGroup()` + `exit = { FocusRequester.Cancel }` + backdrop pointer consumer).
 * - Auto-focuses Host IP card on mount; explicit vertical links connect top row <-> `✕ Close`.
 * - Inner padding sits INSIDE `verticalScroll` so the `✕ Close` pill's `1.03x` focus scale & `2.dp` border never clip.
 * - Gamepad `X` shortcut triggers Scan LAN; `B`/`Back` closes the modal cleanly.
 */
@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun AddHostModal(
    modal: AddHostModalState,
    callbacks: CynthiaTvCallbacks,
) {
    var username by remember(modal.visible) { mutableStateOf("") }
    var password by remember(modal.visible) { mutableStateOf("") }
    var manualToken by remember(modal.visible) { mutableStateOf("") }

    val closeRequester = remember { FocusRequester() }
    val hostIpRequester = remember { FocusRequester() }
    val hostNameRequester = remember { FocusRequester() }
    val scanLanRequester = remember { FocusRequester() }

    LaunchedEffect(modal.visible) {
        if (modal.visible) {
            runCatching { hostIpRequester.requestFocus() }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f))
            .consumeModalBackdropPointer()
            .onKeyEvent { ev ->
                if (ev.type != KeyEventType.KeyDown) return@onKeyEvent false
                when (ev.key) {
                    Key.Back, Key.Escape, Key.ButtonB -> {
                        callbacks.onCloseAddHost()
                        true
                    }

                    Key.ButtonX -> {
                        if (!modal.isScanningLan && !modal.isBusy) {
                            callbacks.onScanLanForHost()
                        }
                        true
                    }

                    else -> false
                }
            }
            .padding(28.dp),
        contentAlignment = Alignment.Center,
    ) {
        // Inner padding placed AFTER verticalScroll so focused `✕ Close` pill never clips on top/right edges.
        Column(
            modifier = Modifier
                .width(790.dp)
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
                    CynthiaEmblemIcon(size = 28.dp)
                    Column {
                        Text(
                            text = "Add Gaming PC",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = CynthiaPalette.TextPrimary,
                        )
                        Text(
                            text = "Press OK on any text field to edit, or move right directly to Scan LAN",
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Spacer(modifier = Modifier.width(14.dp))
                OneUiPillActionButton(
                    label = "Close",
                    icon = CynthiaIcon.CLOSE,
                    modifier = Modifier
                        .focusRequester(closeRequester)
                        .focusProperties {
                            up = FocusRequester.Cancel
                            down = hostIpRequester
                        }
                        .onPreviewKeyEvent { ev ->
                            if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionDown) {
                                runCatching { hostIpRequester.requestFocus() }
                                true
                            } else {
                                false
                            }
                        },
                    onClick = callbacks.onCloseAddHost,
                )
            }

            // Host Address + Host Name + Scan LAN row (Two-Stage Press-to-Edit: zero focus trap!)
            val topRowUpToClose = Modifier.onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown && ev.key == Key.DirectionUp) {
                    runCatching { closeRequester.requestFocus() }
                    true
                } else {
                    false
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TvEditableTextCard(
                    label = "Host IP / Tailscale Address",
                    value = modal.hostAddress,
                    onValueChange = callbacks.onUpdateAddHostAddress,
                    placeholder = "10.0.0.40 or 100.x.y.z",
                    modifier = Modifier
                        .weight(1.35f)
                        .focusRequester(hostIpRequester)
                        .focusProperties {
                            up = closeRequester
                            right = hostNameRequester
                        }
                        .then(topRowUpToClose),
                )
                TvEditableTextCard(
                    label = "Host Name (optional)",
                    value = modal.displayName,
                    onValueChange = callbacks.onUpdateAddHostDisplayName,
                    placeholder = "ejferg-desktop",
                    modifier = Modifier
                        .weight(0.95f)
                        .focusRequester(hostNameRequester)
                        .focusProperties {
                            up = closeRequester
                            left = hostIpRequester
                            right = scanLanRequester
                        }
                        .then(topRowUpToClose),
                )
                OneUiPillActionButton(
                    label = if (modal.isScanningLan) "Scanning…" else "Scan LAN",
                    icon = CynthiaIcon.WIFI,
                    primary = true,
                    modifier = Modifier
                        .focusRequester(scanLanRequester)
                        .focusProperties {
                            up = closeRequester
                            left = hostNameRequester
                        }
                        .then(topRowUpToClose),
                    onClick = {
                        if (!modal.isScanningLan && !modal.isBusy) {
                            callbacks.onScanLanForHost()
                        }
                    },
                )
            }

            // Mode Tabs
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(999.dp))
                    .background(CynthiaPalette.BgSurfaceDeep)
                    .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(999.dp))
                    .padding(5.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                ModeTabButton(
                    label = "QR / PIN (Bridge :47991)",
                    selected = modal.mode == AddHostMode.QR_PAIR,
                    modifier = Modifier.weight(1f),
                    onClick = { callbacks.onSelectAddHostMode(AddHostMode.QR_PAIR) },
                )
                ModeTabButton(
                    label = "Vibepollo Login (:47990)",
                    selected = modal.mode == AddHostMode.CREDENTIALS,
                    modifier = Modifier.weight(1f),
                    onClick = { callbacks.onSelectAddHostMode(AddHostMode.CREDENTIALS) },
                )
                ModeTabButton(
                    label = "Paste Token (:47990)",
                    selected = modal.mode == AddHostMode.TOKEN,
                    modifier = Modifier.weight(1f),
                    onClick = { callbacks.onSelectAddHostMode(AddHostMode.TOKEN) },
                )
            }

            // Mode Content
            when (modal.mode) {
                AddHostMode.QR_PAIR -> {
                    val qr = modal.qrSession
                    if (qr != null) {
                        QrPairingCard(
                            qr = qr,
                            onRefresh = {
                                callbacks.onStartQrPairing(modal.hostAddress, modal.displayName)
                            },
                        )
                    } else {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(18.dp))
                                .background(CynthiaPalette.Surface)
                                .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(18.dp))
                                .padding(18.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "Pair with Phone QR Code or 4-Digit PIN",
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.Bold,
                                    color = CynthiaPalette.TextPrimary,
                                )
                                Text(
                                    text = "Click Scan LAN to auto-find your PC, or enter its IP/Tailscale address and start QR pairing. After pairing, Cynthia pins :47990 HTTPS directly.",
                                    fontSize = 12.sp,
                                    color = CynthiaPalette.TextSecondary,
                                )
                            }
                            Spacer(modifier = Modifier.width(14.dp))
                            OneUiPillActionButton(
                                label = if (modal.isBusy) "Starting…" else "Start QR Pairing",
                                icon = CynthiaIcon.PLUS,
                                primary = true,
                                onClick = {
                                    if (!modal.isBusy) {
                                        callbacks.onStartQrPairing(modal.hostAddress, modal.displayName)
                                    }
                                },
                            )
                        }
                    }
                }

                AddHostMode.CREDENTIALS -> {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(18.dp))
                            .background(CynthiaPalette.Surface)
                            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(18.dp))
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            text = "Direct :47990 HTTPS sign-in (works without Cynthia Bridge; mints a scoped token and pins your host's TLS certificate).",
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            TvEditableTextCard(
                                label = "Vibepollo Username",
                                value = username,
                                onValueChange = { username = it },
                                placeholder = "admin",
                                modifier = Modifier.weight(1f),
                            )
                            TvEditableTextCard(
                                label = "Vibepollo Password",
                                value = password,
                                onValueChange = { password = it },
                                placeholder = "Enter password",
                                isPassword = true,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.End,
                        ) {
                            OneUiPillActionButton(
                                label = if (modal.isBusy) "Connecting…" else "Sign In & Save",
                                icon = CynthiaIcon.SHIELD,
                                primary = true,
                                onClick = {
                                    if (!modal.isBusy) {
                                        callbacks.onSubmitDirectCredentials(
                                            modal.hostAddress,
                                            modal.displayName,
                                            username,
                                            password,
                                        )
                                    }
                                },
                            )
                        }
                    }
                }

                AddHostMode.TOKEN -> {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(18.dp))
                            .background(CynthiaPalette.Surface)
                            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(18.dp))
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            text = "Paste a scoped Bearer API token from Vibepollo Web UI → API Tokens to connect directly over :47990 TOFU HTTPS.",
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                        )
                        TvEditableTextCard(
                            label = "Vibepollo Bearer API Token",
                            value = manualToken,
                            onValueChange = { manualToken = it },
                            placeholder = "Paste Bearer token",
                            isPassword = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.End,
                        ) {
                            OneUiPillActionButton(
                                label = if (modal.isBusy) "Verifying…" else "Connect & Save",
                                icon = CynthiaIcon.SHIELD,
                                primary = true,
                                onClick = {
                                    if (!modal.isBusy) {
                                        callbacks.onSubmitDirectToken(
                                            modal.hostAddress,
                                            modal.displayName,
                                            manualToken,
                                        )
                                    }
                                },
                            )
                        }
                    }
                }
            }

            // Status / Error banners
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
        }
    }
}

@Composable
private fun QrPairingCard(
    qr: QrPairingSessionUi,
    onRefresh: () -> Unit,
) {
    val qrMatrix = remember(qr.verificationUrlComplete) {
        runCatching { QrCodeMatrix.encode(qr.verificationUrlComplete) }.getOrNull()
    }
    val spacedPin = qr.pin.filter { it.isDigit() }.toCharArray().joinToString(" ")
    val mins = (qr.remainingSeconds.coerceAtLeast(0)) / 60
    val secs = (qr.remainingSeconds.coerceAtLeast(0)) % 60
    val countdownLabel = if (qr.expired) {
        "Expired"
    } else {
        "Expires in $mins:${secs.toString().padStart(2, '0')}"
    }
    val countdownColor = when {
        qr.expired || qr.locked -> CynthiaPalette.Danger
        qr.remainingSeconds <= 30 -> CynthiaPalette.WarningText
        else -> CynthiaPalette.Periwinkle
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(20.dp))
            .padding(18.dp),
        horizontalArrangement = Arrangement.spacedBy(22.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // White QR Card
        Box(
            modifier = Modifier
                .size(188.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(Color.White)
                .padding(10.dp),
            contentAlignment = Alignment.Center,
        ) {
            if (qrMatrix != null) {
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val quiet = 4
                    val totalModules = qrMatrix.size + quiet * 2
                    val cell = size.width / totalModules.toFloat()
                    for (y in 0 until qrMatrix.size) {
                        for (x in 0 until qrMatrix.size) {
                            if (qrMatrix.isDark(x, y)) {
                                drawRect(
                                    color = CynthiaPalette.BgCanvas,
                                    topLeft = Offset((x + quiet) * cell, (y + quiet) * cell),
                                    size = Size(cell + 0.5f, cell + 0.5f),
                                )
                            }
                        }
                    }
                }
            } else {
                Text(
                    text = "QR unavailable",
                    color = CynthiaPalette.BgCanvas,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }

        // Right Pairing Details
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "LAN BRIDGE PAIRING • ${qr.hostName}",
                    fontSize = 11.sp,
                    fontFamily = CynthiaFonts.Accent,
                    fontWeight = FontWeight.Bold,
                    color = CynthiaPalette.Periwinkle,
                )
                Text(
                    text = countdownLabel,
                    fontSize = 12.sp,
                    fontFamily = CynthiaFonts.Accent,
                    fontWeight = FontWeight.Bold,
                    color = countdownColor,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                )
            }

            Text(
                text = "1. Scan QR with your phone camera, or open:",
                fontSize = 12.sp,
                color = CynthiaPalette.TextSecondary,
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(CynthiaPalette.BgSurfaceDeep)
                    .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Text(
                    text = qr.verificationUrl,
                    fontSize = 13.sp,
                    fontFamily = CynthiaFonts.Accent,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.Periwinkle,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                )
            }

            Text(
                text = "2. Confirm this 4-digit PIN and tap Approve on your phone:",
                fontSize = 12.sp,
                color = CynthiaPalette.TextSecondary,
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CynthiaPalette.BgSurfaceDeep)
                    .border(1.5.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(14.dp))
                    .padding(vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = spacedPin.ifBlank { "— — — —" },
                    fontSize = 32.sp,
                    fontFamily = CynthiaFonts.Accent,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 6.sp,
                    color = CynthiaPalette.TextPrimary,
                    textAlign = TextAlign.Center,
                    style = TextStyle(fontFeatureSettings = "tnum"),
                )
            }

            Spacer(modifier = Modifier.height(2.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                OneUiPillActionButton(
                    label = "Refresh Code",
                    icon = CynthiaIcon.REFRESH,
                    primary = qr.expired || qr.locked,
                    onClick = onRefresh,
                )
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun ModeTabButton(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Button(
        onClick = onClick,
        modifier = modifier,
        shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
        colors = ButtonDefaults.colors(
            containerColor = if (selected) CynthiaPalette.Accent else Color.Transparent,
            focusedContainerColor = if (selected) CynthiaPalette.AccentHover else CynthiaPalette.SurfaceHover,
            contentColor = if (selected) CynthiaPalette.TextPrimary else CynthiaPalette.TextSecondary,
            focusedContentColor = CynthiaPalette.TextPrimary,
        ),
        border = ButtonDefaults.border(
            border = if (selected) Border.None else Border(BorderStroke(1.dp, Color.Transparent)),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        glow = ButtonDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
        scale = ButtonDefaults.scale(focusedScale = 1.02f),
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}
