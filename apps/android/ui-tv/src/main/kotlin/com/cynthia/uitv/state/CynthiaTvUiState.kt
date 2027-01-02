package com.cynthia.uitv.state

import com.cynthia.core.api.RemoteApp
import com.cynthia.core.input.StickMouseCurve
import com.cynthia.core.model.HostProfile
import com.cynthia.core.model.StreamProfileType
import com.cynthia.core.model.VideoCodec
import com.cynthia.core.model.VideoPacingMode
import com.cynthia.core.network.HostConnectionRoute
import com.cynthia.core.network.HostWatchdogStatus
import com.cynthia.core.network.VpnTransportState
import com.cynthia.core.security.CertRotationPrompt
import com.cynthia.core.webrtc.HostStreamPreferences
import com.cynthia.core.webrtc.StreamTelemetrySnapshot
import com.cynthia.uitv.theme.CynthiaIcon
import kotlin.math.atan2
import kotlin.math.hypot

enum class TvScreen {
    HUB,
    SETTINGS,
    STREAMING,
}

enum class StreamOverlay {
    NONE,
    RADIAL_MENU,
    QUICK_DRAWER,
    PC_TOOLBOX,
}

enum class AddHostMode {
    QR_PAIR,
    CREDENTIALS,
    TOKEN,
}

data class QrPairingSessionUi(
    val pin: String,
    val verificationUrl: String,
    val verificationUrlComplete: String,
    val hostName: String,
    val remainingSeconds: Int,
    val expired: Boolean = false,
    val locked: Boolean = false,
)

data class AddHostModalState(
    val visible: Boolean = false,
    val mode: AddHostMode = AddHostMode.QR_PAIR,
    val hostAddress: String = "",
    val displayName: String = "",
    val isScanningLan: Boolean = false,
    val isBusy: Boolean = false,
    val statusText: String = "",
    val errorText: String = "",
    val qrSession: QrPairingSessionUi? = null,
)

data class SessionConflictState(
    val app: RemoteApp,
    val serverError: String,
)

data class LaunchingStreamState(
    val appTitle: String,
    val statusText: String,
)

enum class SettingsCategory(val label: String, val icon: CynthiaIcon) {
    VIDEO("Video", CynthiaIcon.MONITOR),
    CONTROLLER("Controller", CynthiaIcon.GAMEPAD),
    AUDIO("Audio", CynthiaIcon.VOLUME),
    CONNECTION("Connection", CynthiaIcon.WIFI),
    ABOUT("About", CynthiaIcon.INFO),
}

data class HubHostUiItem(
    val profile: HostProfile,
    val route: HostConnectionRoute,
    val bridgeOnline: Boolean = false,
    val watchdogStatus: HostWatchdogStatus? = null,
)

data class HubAppUiItem(
    val app: RemoteApp,
    val coverUrl: String? = null,
)

data class PcShortcutSpec(
    val id: String,
    val title: String,
    val badge: String,
    val icon: CynthiaIcon,
    val domCodes: List<String>,
    val danger: Boolean = false,
)

object PcShortcutCatalog {
    /** Exact 8 Windows shortcuts matching `packages/client-ui/src/cynthia-ui/pc-toolbox.js`. */
    val WINDOWS_SHORTCUTS: List<PcShortcutSpec> = listOf(
        PcShortcutSpec("win", "WIN", "META", CynthiaIcon.MONITOR, listOf("MetaLeft")),
        PcShortcutSpec("esc", "ESC", "ESC", CynthiaIcon.ARROW_LEFT, listOf("Escape")),
        PcShortcutSpec("f11", "F11", "FULL", CynthiaIcon.MAXIMIZE, listOf("F11")),
        PcShortcutSpec("taskmgr", "Task Manager", "CTRL+SHIFT+ESC", CynthiaIcon.ZAP, listOf("ControlLeft", "ShiftLeft", "Escape")),
        PcShortcutSpec("alt-f4", "Close Window", "ALT+F4", CynthiaIcon.CLOSE, listOf("AltLeft", "F4"), danger = true),
        PcShortcutSpec("win-d", "Switch Desktop", "WIN+D", CynthiaIcon.MONITOR, listOf("MetaLeft", "KeyD")),
        PcShortcutSpec("steam", "Steam Overlay", "SHIFT+TAB", CynthiaIcon.LAYERS, listOf("ShiftLeft", "Tab")),
        PcShortcutSpec("gamebar", "Xbox Game Bar", "WIN+G", CynthiaIcon.ZAP, listOf("MetaLeft", "KeyG")),
    )
}

object RadialMenuGeometry {
    const val STICK_DEADZONE: Float = 0.35f

    /**
     * Pure sector-angle mapper (0=Top, 1=Right, 2=Bottom, 3=Left for 4 sectors;
     * 0=Top, 1=Bottom for 2-wedge Disconnect/Quit sub-ring). Returns -1 within deadzone.
     */
    fun selectSectorFromVector(x: Float, y: Float, sectorCount: Int): Int {
        val mag = hypot(x.toDouble(), y.toDouble())
        if (mag < STICK_DEADZONE || sectorCount <= 0) return -1
        var deg = Math.toDegrees(atan2(y.toDouble(), x.toDouble())) + 90.0
        if (deg < 0.0) deg += 360.0
        val span = 360.0 / sectorCount
        val shifted = (deg + span / 2.0) % 360.0
        return (shifted / span).toInt() % sectorCount
    }
}

data class CynthiaTvUiState(
    val screen: TvScreen = TvScreen.HUB,
    val activeOverlay: StreamOverlay = StreamOverlay.NONE,
    val settingsCategory: SettingsCategory = SettingsCategory.VIDEO,
    val vpnState: VpnTransportState = VpnTransportState(),
    val hosts: List<HubHostUiItem> = emptyList(),
    val selectedHostId: String? = null,
    val apps: List<HubAppUiItem> = emptyList(),
    val activeAppTitle: String = "",
    val activeStreamRouteLabel: String = "Direct :47990 LAN",
    val preferences: HostStreamPreferences = HostStreamPreferences(hostId = "default"),
    val stickMouseEnabled: Boolean = false,
    val telemetryHudEnabled: Boolean = false,
    val telemetry: StreamTelemetrySnapshot = StreamTelemetrySnapshot(),
    val audioMuted: Boolean = false,
    val connectedControllerLabel: String = "Standard / Xbox",
    val stickDeadzonePct: Int = 5,
    val stickMouseCurve: StickMouseCurve = StickMouseCurve.BALANCED,
    val pendingCertRotation: CertRotationPrompt? = null,
    val addHostModal: AddHostModalState = AddHostModalState(),
    val sessionConflict: SessionConflictState? = null,
    val launchingStream: LaunchingStreamState? = null,
    val statusMessage: String = "",
) {
    val isStreaming: Boolean
        get() = screen == TvScreen.STREAMING

    val selectedHost: HubHostUiItem?
        get() = hosts.firstOrNull { it.profile.id == selectedHostId } ?: hosts.firstOrNull()
}

data class CynthiaTvCallbacks(
    val onOpenSettings: () -> Unit = {},
    val onCloseSettings: () -> Unit = {},
    val onSelectSettingsCategory: (SettingsCategory) -> Unit = {},
    val onSelectHost: (String) -> Unit = {},
    val onDeleteHost: (String) -> Unit = {},
    val onLaunchApp: (RemoteApp) -> Unit = {},
    val onRefreshHosts: () -> Unit = {},
    val onAddHost: () -> Unit = {},
    val onCloseAddHost: () -> Unit = {},
    val onSelectAddHostMode: (AddHostMode) -> Unit = {},
    val onUpdateAddHostAddress: (String) -> Unit = {},
    val onUpdateAddHostDisplayName: (String) -> Unit = {},
    val onScanLanForHost: () -> Unit = {},
    val onStartQrPairing: (hostAddress: String, displayName: String) -> Unit = { _, _ -> },
    val onSubmitDirectCredentials: (hostAddress: String, displayName: String, username: String, password: String) -> Unit = { _, _, _, _ -> },
    val onSubmitDirectToken: (hostAddress: String, displayName: String, token: String) -> Unit = { _, _, _ -> },
    val onForceLaunchConflict: () -> Unit = {},
    val onDismissConflict: () -> Unit = {},
    val onCancelLaunching: () -> Unit = {},
    val onUpdatePreferences: (HostStreamPreferences) -> Unit = {},
    val onUpdateDeadzonePct: (Int) -> Unit = {},
    val onUpdateStickMouseCurve: (StickMouseCurve) -> Unit = {},
    val onSelectOverlay: (StreamOverlay) -> Unit = {},
    val onToggleStickMouse: () -> Unit = {},
    val onToggleTelemetryHud: () -> Unit = {},
    val onToggleAudioMute: () -> Unit = {},
    val onRequestInstantIdr: () -> Unit = {},
    val onApplyReconnect: (bitrateKbps: Int, pacingMode: VideoPacingMode) -> Unit = { _, _ -> },
    val onSendPcShortcut: (PcShortcutSpec) -> Unit = {},
    val onDisconnectStream: () -> Unit = {},
    val onQuitHostApp: () -> Unit = {},
    val onApproveCertRotation: (CertRotationPrompt) -> Unit = {},
    val onRejectCertRotation: (String) -> Unit = {},
)

object BitrateStepCatalog {
    val GIGE_STEPS_KBPS: List<Int> = listOf(
        15_000, 25_000, 35_000, 45_000, 55_000, 65_000, 80_000, 100_000, 120_000, 150_000,
    )

    val WAN_STEPS_KBPS: List<Int> = listOf(
        25_000, 30_000, 35_000, 40_000, 45_000, 50_000, 55_000,
    )

    fun stepsFor(profileType: StreamProfileType): List<Int> = when (profileType) {
        StreamProfileType.LOCAL_GIGE -> GIGE_STEPS_KBPS
        StreamProfileType.REMOTE_TAILSCALE_WAN -> WAN_STEPS_KBPS
    }
}
