package com.voidlink.tv

import android.os.Bundle
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.lifecycleScope
import com.voidlink.core.input.AndroidInputDeviceRumbleSink
import com.voidlink.core.input.CompositeRumbleSink
import com.voidlink.core.input.NativeGamepadInputEngine
import com.voidlink.core.input.UsbHidRumbleBridge
import com.voidlink.core.network.TailscaleNetworkMonitor
import com.voidlink.core.security.JsonFileCertPinStore
import com.voidlink.core.security.TofuCertificateManager
import com.voidlink.core.webrtc.HardwareVideoSurfaceProvider
import com.voidlink.core.webrtc.SessionLifecycleState
import com.voidlink.core.webrtc.WebRtcSessionEngine
import com.voidlink.uitv.hub.VoidLinkTvAppShell
import com.voidlink.uitv.state.StreamOverlay
import com.voidlink.uitv.state.TvScreen
import com.voidlink.uitv.state.VoidLinkTvCallbacks
import com.voidlink.uitv.state.VoidLinkTvUiState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.io.File

class MainActivity : ComponentActivity() {
    private val surfaceProvider = HardwareVideoSurfaceProvider()
    private val uiState = MutableStateFlow(VoidLinkTvUiState())

    private lateinit var tofuManager: TofuCertificateManager
    private lateinit var networkMonitor: TailscaleNetworkMonitor
    private lateinit var sessionEngine: WebRtcSessionEngine
    private lateinit var inputEngine: NativeGamepadInputEngine

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        tofuManager = TofuCertificateManager(
            pinStore = JsonFileCertPinStore(File(filesDir, "tofu-cert-pins.json"))
        )
        networkMonitor = TailscaleNetworkMonitor(applicationContext).apply { start() }
        sessionEngine = WebRtcSessionEngine(
            context = applicationContext,
            surfaceProvider = surfaceProvider,
        )

        val rumbleSink = CompositeRumbleSink(
            listOf(
                AndroidInputDeviceRumbleSink(),
                UsbHidRumbleBridge(applicationContext),
            )
        )
        inputEngine = NativeGamepadInputEngine(
            sendJson = { sessionEngine.sendInputText(it) },
            sendBinary = { sessionEngine.sendInputBinary(it) },
            rumbleSink = rumbleSink,
            onOpenRadialMenu = {
                val nextOverlay = if (uiState.value.activeOverlay == StreamOverlay.NONE) {
                    StreamOverlay.RADIAL_MENU
                } else {
                    StreamOverlay.NONE
                }
                setActiveOverlay(nextOverlay)
            },
        )
        sessionEngine.onDataChannelOpen = { inputEngine.reannounceAll() }
        sessionEngine.onDataChannelTextMessage = { inputEngine.handleHostFeedbackJson(it) }

        observeCoreFlows()

        val callbacks = VoidLinkTvCallbacks(
            onOpenSettings = { uiState.update { it.copy(screen = TvScreen.SETTINGS) } },
            onCloseSettings = { uiState.update { it.copy(screen = TvScreen.HUB) } },
            onSelectSettingsCategory = { cat -> uiState.update { it.copy(settingsCategory = cat) } },
            onSelectHost = { id -> uiState.update { it.copy(selectedHostId = id) } },
            onUpdatePreferences = { prefs -> uiState.update { it.copy(preferences = prefs) } },
            onUpdateDeadzonePct = { pct -> uiState.update { it.copy(stickDeadzonePct = pct) } },
            onUpdateStickMouseCurve = { curve ->
                inputEngine.options = inputEngine.options.copy(stickMouseCurve = curve)
                uiState.update { it.copy(stickMouseCurve = curve) }
            },
            onSelectOverlay = { overlay -> setActiveOverlay(overlay) },
            onToggleStickMouse = {
                val enabled = inputEngine.toggleStickMouse()
                uiState.update { it.copy(stickMouseEnabled = enabled) }
            },
            onToggleTelemetryHud = {
                val nextEnabled = !uiState.value.telemetryHudEnabled
                sessionEngine.setTelemetrySamplingEnabled(nextEnabled)
                uiState.update { it.copy(telemetryHudEnabled = nextEnabled) }
            },
            onToggleAudioMute = {
                val nextMuted = !uiState.value.audioMuted
                sessionEngine.setAudioMuted(nextMuted)
                uiState.update { it.copy(audioMuted = nextMuted) }
            },
            onRequestInstantIdr = { sessionEngine.requestInstantIdr() },
            onSendPcShortcut = { sc -> inputEngine.sendKeyCombo(sc.domCodes) },
            onDisconnectStream = {
                lifecycleScope.launch {
                    sessionEngine.stopSession(deleteRemote = true)
                    setActiveOverlay(StreamOverlay.NONE)
                    uiState.update { it.copy(screen = TvScreen.HUB) }
                }
            },
            onQuitHostApp = {
                lifecycleScope.launch {
                    sessionEngine.stopSession(deleteRemote = true)
                    setActiveOverlay(StreamOverlay.NONE)
                    uiState.update { it.copy(screen = TvScreen.HUB) }
                }
            },
            onApproveCertRotation = { prompt ->
                tofuManager.approveRotation(prompt)
            },
            onRejectCertRotation = { hostKey ->
                tofuManager.rejectRotation(hostKey)
            },
        )

        setContent {
            val state by uiState.collectAsState()
            VoidLinkTvAppShell(
                state = state,
                callbacks = callbacks,
                surfaceProvider = surfaceProvider,
            )
        }
    }

    private fun setActiveOverlay(overlay: StreamOverlay) {
        inputEngine.inputSuspended = overlay != StreamOverlay.NONE
        uiState.update { it.copy(activeOverlay = overlay) }
    }

    private fun observeCoreFlows() {
        lifecycleScope.launch {
            networkMonitor.state.collect { vpn ->
                uiState.update { it.copy(vpnState = vpn) }
            }
        }
        lifecycleScope.launch {
            tofuManager.pendingRotation.collect { prompt ->
                uiState.update { it.copy(pendingCertRotation = prompt) }
            }
        }
        lifecycleScope.launch {
            sessionEngine.telemetry.collect { snap ->
                uiState.update { it.copy(telemetry = snap) }
            }
        }
        lifecycleScope.launch {
            inputEngine.connectedDevices.collect { devices ->
                val label = devices.firstOrNull() ?: "Standard / Xbox"
                uiState.update { it.copy(connectedControllerLabel = label) }
            }
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val streaming = sessionEngine.state.value == SessionLifecycleState.STREAMING ||
            uiState.value.isStreaming
        if (streaming && uiState.value.activeOverlay == StreamOverlay.NONE && inputEngine.onKeyEvent(event)) {
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        val streaming = sessionEngine.state.value == SessionLifecycleState.STREAMING ||
            uiState.value.isStreaming
        if (streaming && uiState.value.activeOverlay == StreamOverlay.NONE && inputEngine.onGenericMotionEvent(event)) {
            return true
        }
        return super.dispatchGenericMotionEvent(event)
    }

    override fun onDestroy() {
        networkMonitor.stop()
        inputEngine.disconnectAll()
        sessionEngine.dispose()
        surfaceProvider.detachSurface()
        super.onDestroy()
    }
}
