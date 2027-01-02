package com.cynthia.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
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
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaPalette

/**
 * 10-foot Cynthia-themed Add Host, LAN Scan, and RFC 8628 QR / 4-Digit PIN Pairing Modal.
 * Supports:
 * - One-click Scan LAN (`:47991/vibepollo-bridge/ping`) -> automatic QR / 4-digit PIN pairing
 * - Bridge-free direct `:47990` Vibepollo admin login (mints least-privilege token + pins TOFU cert)
 * - Bridge-free direct `:47990` scoped Bearer API token entry (pins TOFU cert)
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun AddHostModal(
    modal: AddHostModalState,
    callbacks: CynthiaTvCallbacks,
) {
    var username by remember(modal.visible) { mutableStateOf("") }
    var password by remember(modal.visible) { mutableStateOf("") }
    var manualToken by remember(modal.visible) { mutableStateOf("") }

    val textFieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = CynthiaPalette.TextPrimary,
        unfocusedTextColor = CynthiaPalette.TextPrimary,
        focusedContainerColor = CynthiaPalette.SurfaceHover,
        unfocusedContainerColor = CynthiaPalette.BgCanvasDeep,
        focusedBorderColor = CynthiaPalette.FocusRing,
        unfocusedBorderColor = CynthiaPalette.BorderStrong,
        focusedLabelColor = CynthiaPalette.Periwinkle,
        unfocusedLabelColor = CynthiaPalette.TextSecondary,
        cursorColor = CynthiaPalette.Periwinkle,
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f))
            .padding(28.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(780.dp)
                .clip(RoundedCornerShape(26.dp))
                .background(CynthiaPalette.SurfaceOverlay)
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
                    CynthiaEmblemIcon(size = 28.dp)
                    Column {
                        Text(
                            text = "Add Gaming PC",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = CynthiaPalette.TextPrimary,
                        )
                        Text(
                            text = "Scan LAN for Cynthia Bridge (:47991) or connect directly via :47990 TOFU HTTPS",
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                        )
                    }
                }
                OneUiPillActionButton(
                    label = "Close",
                    icon = CynthiaIcon.CLOSE,
                    onClick = callbacks.onCloseAddHost,
                )
            }

            // Host IP + Scan LAN row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OutlinedTextField(
                    value = modal.hostAddress,
                    onValueChange = callbacks.onUpdateAddHostAddress,
                    label = { Text("Host IP or Tailscale Address (e.g. 10.0.0.40 or 100.x.y.z)") },
                    singleLine = true,
                    colors = textFieldColors,
                    modifier = Modifier.weight(1.4f),
                )
                OutlinedTextField(
                    value = modal.displayName,
                    onValueChange = callbacks.onUpdateAddHostDisplayName,
                    label = { Text("Name (optional)") },
                    singleLine = true,
                    colors = textFieldColors,
                    modifier = Modifier.weight(0.8f),
                )
                OneUiPillActionButton(
                    label = if (modal.isScanningLan) "Scanning…" else "Scan LAN",
                    icon = CynthiaIcon.WIFI,
                    primary = true,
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
                    .background(CynthiaPalette.BgCanvasDeep)
                    .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(999.dp))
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
                                .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(18.dp))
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
                            .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(18.dp))
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            text = "Direct :47990 HTTPS sign-in (works without Cynthia Bridge; mints a scoped token and pins your host's TLS certificate).",
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            OutlinedTextField(
                                value = username,
                                onValueChange = { username = it },
                                label = { Text("Vibepollo Username") },
                                singleLine = true,
                                colors = textFieldColors,
                                modifier = Modifier.weight(1f),
                            )
                            OutlinedTextField(
                                value = password,
                                onValueChange = { password = it },
                                label = { Text("Vibepollo Password") },
                                singleLine = true,
                                visualTransformation = PasswordVisualTransformation(),
                                colors = textFieldColors,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.End,
                        ) {
                            OneUiPillActionButton(
                                label = if (modal.isBusy) "Connecting…" else "Sign In & Pin Host",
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
                            .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(18.dp))
                            .padding(16.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(
                            text = "Paste a scoped Bearer API token from Vibepollo Web UI → API Tokens to connect directly over :47990 TOFU HTTPS.",
                            fontSize = 12.sp,
                            color = CynthiaPalette.TextSecondary,
                        )
                        OutlinedTextField(
                            value = manualToken,
                            onValueChange = { manualToken = it },
                            label = { Text("Vibepollo Bearer API Token") },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            colors = textFieldColors,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.End,
                        ) {
                            OneUiPillActionButton(
                                label = if (modal.isBusy) "Verifying…" else "Connect & Pin Host",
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
        qr.remainingSeconds <= 30 -> CynthiaPalette.Warning
        else -> CynthiaPalette.Periwinkle
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(20.dp))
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
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    color = CynthiaPalette.Periwinkle,
                )
                Text(
                    text = countdownLabel,
                    fontSize = 12.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    color = countdownColor,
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
                    .background(CynthiaPalette.BgCanvasDeep)
                    .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Text(
                    text = qr.verificationUrl,
                    fontSize = 13.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.Periwinkle,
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
                    .background(CynthiaPalette.BgCanvasDeep)
                    .border(1.5.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(14.dp))
                    .padding(vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = spacedPin.ifBlank { "— — — —" },
                    fontSize = 32.sp,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 6.sp,
                    color = CynthiaPalette.TextPrimary,
                    textAlign = TextAlign.Center,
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
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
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
