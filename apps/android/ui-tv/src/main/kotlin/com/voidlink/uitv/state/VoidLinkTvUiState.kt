package com.voidlink.uitv.state

import com.voidlink.core.api.RemoteApp
import com.voidlink.core.input.StickMouseCurve
import com.voidlink.core.model.HostProfile
import com.voidlink.core.model.StreamProfileType
import com.voidlink.core.model.VideoCodec
import com.voidlink.core.model.VideoPacingMode
import com.voidlink.core.network.HostConnectionRoute
import com.voidlink.core.network.HostWatchdogStatus
import com.voidlink.core.network.VpnTransportState
import com.voidlink.core.security.CertRotationPrompt
import com.voidlink.core.webrtc.HostStreamPreferences
import com.voidlink.core.webrtc.StreamTelemetrySnapshot
import com.voidlink.uitv.theme.VoidLinkIcon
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

enum class SettingsCategory(val label: String, val icon: VoidLinkIcon) {
    VIDEO("Video", VoidLinkIcon.MONITOR),
    CONTROLLER("Controller", VoidLinkIcon.GAMEPAD),
    AUDIO("Audio", VoidLinkIcon.VOLUME),
    CONNECTION("Connection", VoidLinkIcon.WIFI),
    ABOUT("About", VoidLinkIcon.INFO),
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
    val icon: VoidLinkIcon,
    val domCodes: List<String>,
    val danger: Boolean = false,
)

object PcShortcutCatalog {
    /** Exact 8 Windows shortcuts matching `packages/client-ui/src/voidlink-ui/pc-toolbox.js`. */
    val WINDOWS_SHORTCUTS: List<PcShortcutSpec> = listOf(
        PcShortcutSpec("win", "WIN", "META", VoidLinkIcon.MONITOR, listOf("MetaLeft")),
        PcShortcutSpec("esc", "ESC", "ESC", VoidLinkIcon.ARROW_LEFT, listOf("Escape")),
        PcShortcutSpec("f11", "F11", "FULL", VoidLinkIcon.MAXIMIZE, listOf("F11")),
        PcShortcutSpec("taskmgr", "Task Manager", "CTRL+SHIFT+ESC", VoidLinkIcon.ZAP, listOf("ControlLeft", "ShiftLeft", "Escape")),
        PcShortcutSpec("alt-f4", "Close Window", "ALT+F4", VoidLinkIcon.CLOSE, listOf("AltLeft", "F4"), danger = true),
        PcShortcutSpec("win-d", "Switch Desktop", "WIN+D", VoidLinkIcon.MONITOR, listOf("MetaLeft", "KeyD")),
        PcShortcutSpec("steam", "Steam Overlay", "SHIFT+TAB", VoidLinkIcon.LAYERS, listOf("ShiftLeft", "Tab")),
        PcShortcutSpec("gamebar", "Xbox Game Bar", "WIN+G", VoidLinkIcon.ZAP, listOf("MetaLeft", "KeyG")),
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

data class VoidLinkTvUiState(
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
    val statusMessage: String = "",
) {
    val isStreaming: Boolean
        get() = screen == TvScreen.STREAMING

    val selectedHost: HubHostUiItem?
        get() = hosts.firstOrNull { it.profile.id == selectedHostId } ?: hosts.firstOrNull()
}

data class VoidLinkTvCallbacks(
    val onOpenSettings: () -> Unit = {},
    val onCloseSettings: () -> Unit = {},
    val onSelectSettingsCategory: (SettingsCategory) -> Unit = {},
    val onSelectHost: (String) -> Unit = {},
    val onLaunchApp: (RemoteApp) -> Unit = {},
    val onRefreshHosts: () -> Unit = {},
    val onAddHost: () -> Unit = {},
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
