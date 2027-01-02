package com.cynthia.core.webrtc

import android.content.Context
import com.cynthia.core.audio.AudioChannelLayout
import com.cynthia.core.audio.OpusSdpTuner
import com.cynthia.core.audio.WebRtcAudioModuleFactory
import com.cynthia.core.api.CreateWebRtcSessionRequest
import com.cynthia.core.api.IceCandidateDto
import com.cynthia.core.api.RemoteApp
import com.cynthia.core.api.VibepolloApiClient
import com.cynthia.core.model.StreamConfig
import com.cynthia.core.model.VideoPacingMode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import org.webrtc.CandidatePairChangeEvent
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SoftwareVideoEncoderFactory
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

enum class SessionLifecycleState {
    IDLE,
    CREATING_SESSION,
    NEGOTIATING_WEBRTC,
    STREAMING,
    DISCONNECTED,
    FAILED,
}

data class ActiveIcePairInfo(
    val localCandidate: String = "",
    val remoteCandidate: String = "",
    val localIp: String = "",
    val remoteIp: String = "",
    val classification: IcePathClassification = IcePathClassification.OTHER,
    val isTailscaleDirect: Boolean = false,
    val isRelay: Boolean = false,
    val summaryLabel: String = "",
)

/**
 * Native WebRTC PeerConnection engine for Cynthia (`:core-client`).
 *
 * - Configures `PeerConnectionFactory.Options.networkIgnoreMask = 0` so Tailscale `tun0`
 *   (`100.64.0.0/10`) UDP host candidates pair directly without DERP relay fallback.
 * - Uses [ZeroCopyVideoDecoderFactory] bound directly to `SurfaceView.holder.surface`
 *   (zero `SurfaceTextureHelper` / `EglRenderer` 8-bit shader path).
 * - Creates the `"input"` DataChannel (`ordered = true`, `maxRetransmits = 0`) for gamepad,
 *   mouse, keyboard, and `latency_resync` (Instant IDR) signaling.
 */
class WebRtcSessionEngine(
    context: Context,
    val surfaceProvider: HardwareVideoSurfaceProvider,
    private val preferHdr10Hevc: Boolean = true,
) {
    companion object {
        private val webrtcInitialized = AtomicBoolean(false)
        private const val ICE_FLUSH_DELAY_MS: Long = 60L
        private const val ICE_POLL_INTERVAL_MS: Long = 250L

        private fun ensureWebRtcInitialized(appContext: Context) {
            if (webrtcInitialized.compareAndSet(false, true)) {
                val initOpts = PeerConnectionFactory.InitializationOptions.builder(appContext)
                    .setEnableInternalTracer(false)
                    .createInitializationOptions()
                PeerConnectionFactory.initialize(initOpts)
            }
        }
    }

    private val appContext: Context = context.applicationContext
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val decoderFactory = ZeroCopyVideoDecoderFactory(
        surfaceProvider = surfaceProvider,
        preferHdr10Hevc = preferHdr10Hevc,
    )

    private val audioDeviceModule by lazy {
        WebRtcAudioModuleFactory.create(appContext)
    }

    private val peerConnectionFactory: PeerConnectionFactory by lazy {
        ensureWebRtcInitialized(appContext)
        val options = IceCandidateAnalyzer.createTailscaleAwareFactoryOptions()
        PeerConnectionFactory.builder()
            .setOptions(options)
            .setAudioDeviceModule(audioDeviceModule)
            .setVideoEncoderFactory(SoftwareVideoEncoderFactory())
            .setVideoDecoderFactory(decoderFactory)
            .createPeerConnectionFactory()
    }

    private val instantIdrController = InstantIdrController()

    private val _state = MutableStateFlow(SessionLifecycleState.IDLE)
    val state: StateFlow<SessionLifecycleState> = _state.asStateFlow()

    val decoderTelemetry: StateFlow<HardwareDecoderTelemetry> = decoderFactory.telemetry

    private val _activeIcePair = MutableStateFlow(ActiveIcePairInfo())
    val activeIcePair: StateFlow<ActiveIcePairInfo> = _activeIcePair.asStateFlow()

    private val _telemetry = MutableStateFlow(StreamTelemetrySnapshot())
    val telemetry: StateFlow<StreamTelemetrySnapshot> = _telemetry.asStateFlow()

    private val telemetryAggregator = StreamTelemetryAggregator()
    private val telemetryEnabled = AtomicBoolean(false)
    private var telemetryJob: Job? = null

    private val generation = AtomicLong(0L)
    private val localCandidatesQueue = ConcurrentLinkedQueue<IceCandidateDto>()
    private val remoteCandidateCursor = AtomicInteger(0)

    @Volatile
    private var activeApiClient: VibepolloApiClient? = null

    @Volatile
    private var activeSessionId: String? = null

    @Volatile
    private var peerConnection: PeerConnection? = null

    @Volatile
    private var inputChannel: DataChannel? = null

    private var iceFlushJob: Job? = null
    private var icePollJob: Job? = null

    var onDataChannelTextMessage: ((String) -> Unit)? = null
    var onDataChannelOpen: (() -> Unit)? = null

    suspend fun startSession(
        apiClient: VibepolloApiClient,
        app: RemoteApp,
        resolvedProfile: ResolvedStreamProfile,
        resume: Boolean = app.running,
        clientUuid: String? = null,
        onStatusMessage: ((String) -> Unit)? = null,
    ) = startSession(
        apiClient = apiClient,
        app = app,
        config = resolvedProfile.streamConfig,
        resume = resume,
        clientUuid = clientUuid,
        videoMaxFrameAgeMsOverride = resolvedProfile.videoMaxFrameAgeMs,
        onStatusMessage = onStatusMessage,
    )

    suspend fun startSession(
        apiClient: VibepolloApiClient,
        app: RemoteApp,
        config: StreamConfig,
        resume: Boolean = app.running,
        clientUuid: String? = null,
        videoMaxFrameAgeMsOverride: Int? = null,
        onStatusMessage: ((String) -> Unit)? = null,
    ) {
        val gen = generation.incrementAndGet()
        teardownInternal(deleteRemote = true)

        activeApiClient = apiClient
        _state.value = SessionLifecycleState.CREATING_SESSION
        onStatusMessage?.invoke(if (resume) "Resuming ${app.title}…" else "Creating WebRTC session…")

        val maxFrameAgeMs = videoMaxFrameAgeMsOverride ?: when (config.pacingMode) {
            VideoPacingMode.BALANCED -> 30
            else -> (1000 / config.fps.coerceAtLeast(30)).coerceIn(5, 33)
        }

        val created = apiClient.createSession(
            request = CreateWebRtcSessionRequest(
                appId = app.id.toIntOrNull() ?: 0,
                resume = resume,
                width = config.width,
                height = config.height,
                fps = config.fps,
                codec = config.codec.wireName,
                bitrateKbps = config.bitrateKbps,
                hdr = config.hdr,
                audioChannels = config.audioChannels,
                hostAudio = config.playAudioOnPc,
                videoPacingMode = config.pacingMode.wireName,
                videoMaxFrameAgeMs = maxFrameAgeMs,
                clientUuid = clientUuid,
            ),
            onStatus = onStatusMessage,
        )

        val sessionId = created.session?.id
            ?: throw IllegalStateException("Vibepollo returned an empty session ID.")
        if (gen != generation.get()) {
            apiClient.deleteSessionQuietly(sessionId)
            return
        }
        activeSessionId = sessionId
        _state.value = SessionLifecycleState.NEGOTIATING_WEBRTC
        onStatusMessage?.invoke("Negotiating WebRTC HDR10 stream…")

        try {
            val iceServers = created.iceServers.flatMap { dto ->
                dto.urls.map { url ->
                    PeerConnection.IceServer.builder(url).apply {
                        if (!dto.username.isNullOrBlank()) setUsername(dto.username)
                        if (!dto.credential.isNullOrBlank()) setPassword(dto.credential)
                    }.createIceServer()
                }
            }

            val rtcConfig = IceCandidateAnalyzer.createRtcConfiguration(iceServers)

            val pendingRemoteIce = ConcurrentLinkedQueue<IceCandidate>()
            val remoteDescriptionSet = AtomicBoolean(false)

            val observer = object : PeerConnection.Observer {
                override fun onSignalingChange(newState: PeerConnection.SignalingState?) = Unit

                override fun onIceConnectionChange(newState: PeerConnection.IceConnectionState?) {
                    if (gen != generation.get()) return
                    when (newState) {
                        PeerConnection.IceConnectionState.CONNECTED,
                        PeerConnection.IceConnectionState.COMPLETED,
                        -> _state.value = SessionLifecycleState.STREAMING

                        PeerConnection.IceConnectionState.FAILED ->
                            _state.value = SessionLifecycleState.FAILED

                        PeerConnection.IceConnectionState.DISCONNECTED,
                        PeerConnection.IceConnectionState.CLOSED,
                        -> _state.value = SessionLifecycleState.DISCONNECTED

                        else -> Unit
                    }
                }

                override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
                override fun onIceGatheringChange(newState: PeerConnection.IceGatheringState?) = Unit

                override fun onIceCandidate(candidate: IceCandidate?) {
                    if (gen != generation.get() || candidate == null) return
                    localCandidatesQueue.add(
                        IceCandidateDto(
                            candidate = candidate.sdp,
                            sdpMid = candidate.sdpMid ?: "",
                            sdpMLineIndex = candidate.sdpMLineIndex,
                        )
                    )
                    scheduleLocalIceFlush(gen, apiClient, sessionId)
                }

                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) = Unit
                override fun onAddStream(stream: MediaStream?) = Unit
                override fun onRemoveStream(stream: MediaStream?) = Unit
                override fun onDataChannel(channel: DataChannel?) = Unit
                override fun onRenegotiationNeeded() = Unit
                override fun onAddTrack(receiver: RtpReceiver?, streams: Array<out MediaStream>?) = Unit
                override fun onTrack(transceiver: RtpTransceiver?) = Unit

                override fun onSelectedCandidatePairChanged(event: CandidatePairChangeEvent?) {
                    if (gen != generation.get() || event == null) return
                    _activeIcePair.value = IceCandidateAnalyzer.classifyPair(
                        localSdp = event.local?.sdp,
                        remoteSdp = event.remote?.sdp,
                    )
                }
            }

            val pc = peerConnectionFactory.createPeerConnection(rtcConfig, observer)
                ?: throw IllegalStateException("Failed to create WebRTC PeerConnection.")
            peerConnection = pc

            val recvOnly = RtpTransceiver.RtpTransceiverInit(
                RtpTransceiver.RtpTransceiverDirection.RECV_ONLY
            )
            pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO, recvOnly)
            pc.addTransceiver(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO, recvOnly)

            val dcInit = DataChannel.Init().apply {
                ordered = true
                maxRetransmits = 0
            }
            val dc = pc.createDataChannel(WebRtcDefaults.VIBEPOLLO_INPUT_CHANNEL, dcInit)
            inputChannel = dc
            dc.registerObserver(object : DataChannel.Observer {
                override fun onBufferedAmountChange(previousAmount: Long) = Unit

                override fun onStateChange() {
                    if (gen == generation.get() && dc.state() == DataChannel.State.OPEN) {
                        onDataChannelOpen?.invoke()
                    }
                }

                override fun onMessage(buffer: DataChannel.Buffer?) {
                    if (gen != generation.get() || buffer == null || buffer.binary) return
                    val data = buffer.data ?: return
                    val bytes = ByteArray(data.remaining())
                    data.get(bytes)
                    onDataChannelTextMessage?.invoke(String(bytes, Charsets.UTF_8))
                }
            })

            startRemoteIcePolling(gen, apiClient, sessionId, pc, pendingRemoteIce, remoteDescriptionSet)

            val audioLayout = AudioChannelLayout.fromChannelCount(config.audioChannels)
            val rawOffer = pc.createOfferSuspend()
            var offerSdp = SdpMunger.enforceHevcMainTier(rawOffer.description)
            offerSdp = SdpMunger.applyVideoBitrateFloor(offerSdp, config.bitrateKbps, config.width)
            offerSdp = OpusSdpTuner.tuneOpusFmtp(offerSdp, audioLayout)
            if (config.pacingMode == VideoPacingMode.SMOOTHNESS) {
                offerSdp = SdpMunger.declinePlayoutDelay(offerSdp)
            }
            val mungedOffer = SessionDescription(rawOffer.type, offerSdp)
            pc.setLocalDescriptionSuspend(mungedOffer)

            val answerResp = apiClient.sendOfferAndWaitForAnswer(sessionId, offerSdp)
            if (gen != generation.get()) return

            var answerSdp = SdpMunger.separateAudioSync(
                SdpMunger.enforceHevcMainTier(answerResp.sdp.orEmpty())
            )
            answerSdp = SdpMunger.applyVideoBitrateFloor(answerSdp, config.bitrateKbps, config.width)
            answerSdp = OpusSdpTuner.tuneOpusFmtp(answerSdp, audioLayout)
            pc.setRemoteDescriptionSuspend(SessionDescription(SessionDescription.Type.ANSWER, answerSdp))
            remoteDescriptionSet.set(true)

            while (true) {
                val queued = pendingRemoteIce.poll() ?: break
                pc.addIceCandidate(queued)
            }
            if (telemetryEnabled.get()) {
                ensureTelemetryLoopRunning(gen)
            }
        } catch (err: Exception) {
            teardownInternal(deleteRemote = true)
            _state.value = SessionLifecycleState.FAILED
            throw err
        }
    }

    /** Enables or disables 1 Hz `RTCStatsReport` sampling (zero polling overhead while HUD is hidden). */
    fun setTelemetrySamplingEnabled(enabled: Boolean) {
        telemetryEnabled.set(enabled)
        if (enabled) {
            ensureTelemetryLoopRunning(generation.get())
        } else {
            telemetryJob?.cancel()
            telemetryJob = null
        }
    }

    fun setAudioMuted(muted: Boolean) {
        audioDeviceModule.setSpeakerMute(muted)
    }

    /** Sends `{"type":"latency_resync"}` over the `"input"` DataChannel for 1-click Instant IDR. */
    fun requestInstantIdr(): InstantIdrResult =
        instantIdrController.trigger { payload -> sendInputText(payload) }

    fun sendInputText(jsonPayload: String): Boolean {
        val dc = inputChannel ?: return false
        if (dc.state() != DataChannel.State.OPEN) return false
        val bytes = jsonPayload.toByteArray(Charsets.UTF_8)
        return dc.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), false))
    }

    fun sendInputBinary(bytes: ByteArray): Boolean {
        val dc = inputChannel ?: return false
        if (dc.state() != DataChannel.State.OPEN) return false
        return dc.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), true))
    }

    fun activePeerConnection(): PeerConnection? = peerConnection

    suspend fun stopSession(deleteRemote: Boolean = true) {
        generation.incrementAndGet()
        teardownInternal(deleteRemote = deleteRemote)
        _state.value = SessionLifecycleState.IDLE
    }

    fun dispose() {
        generation.incrementAndGet()
        iceFlushJob?.cancel()
        icePollJob?.cancel()
        telemetryJob?.cancel()
        runCatching { inputChannel?.close() }
        runCatching { peerConnection?.close() }
        runCatching { peerConnection?.dispose() }
        inputChannel = null
        peerConnection = null
        activeSessionId = null
        activeApiClient = null
    }

    private suspend fun teardownInternal(deleteRemote: Boolean) {
        val api = activeApiClient
        val sessionId = activeSessionId
        activeSessionId = null
        iceFlushJob?.cancel()
        icePollJob?.cancel()
        telemetryJob?.cancel()
        iceFlushJob = null
        icePollJob = null
        telemetryJob = null
        telemetryAggregator.reset()
        _telemetry.value = StreamTelemetrySnapshot()
        localCandidatesQueue.clear()
        remoteCandidateCursor.set(0)
        instantIdrController.reset()

        runCatching { inputChannel?.close() }
        inputChannel = null
        runCatching { peerConnection?.close() }
        runCatching { peerConnection?.dispose() }
        peerConnection = null

        if (deleteRemote && api != null && !sessionId.isNullOrBlank()) {
            api.deleteSessionQuietly(sessionId)
        }
    }

    private fun ensureTelemetryLoopRunning(gen: Long) {
        if (telemetryJob?.isActive == true) return
        telemetryJob = scope.launch {
            while (isActive && telemetryEnabled.get() && gen == generation.get()) {
                val pc = peerConnection
                if (pc != null) {
                    val snapshot = runCatching {
                        suspendCancellableCoroutine<StreamTelemetrySnapshot> { cont ->
                            pc.getStats { report ->
                                val snap = telemetryAggregator.ingest(
                                    report = report,
                                    decoder = decoderFactory.telemetry.value,
                                    fallbackIcePair = _activeIcePair.value,
                                )
                                if (cont.isActive) cont.resume(snap)
                            }
                        }
                    }.getOrNull()
                    if (snapshot != null && gen == generation.get()) {
                        _telemetry.value = snapshot
                    }
                }
                delay(1_000L)
            }
        }
    }

    private fun scheduleLocalIceFlush(
        gen: Long,
        apiClient: VibepolloApiClient,
        sessionId: String,
    ) {
        if (iceFlushJob?.isActive == true) return
        iceFlushJob = scope.launch {
            delay(ICE_FLUSH_DELAY_MS)
            if (gen != generation.get()) return@launch
            val batch = ArrayList<IceCandidateDto>()
            while (true) {
                val next = localCandidatesQueue.poll() ?: break
                batch.add(next)
            }
            if (batch.isNotEmpty()) {
                runCatching { apiClient.postIceCandidates(sessionId, batch) }
            }
        }
    }

    private fun startRemoteIcePolling(
        gen: Long,
        apiClient: VibepolloApiClient,
        sessionId: String,
        pc: PeerConnection,
        pendingRemoteIce: ConcurrentLinkedQueue<IceCandidate>,
        remoteDescriptionSet: AtomicBoolean,
    ) {
        icePollJob?.cancel()
        icePollJob = scope.launch {
            while (isActive && gen == generation.get()) {
                val stateNow = _state.value
                if (stateNow == SessionLifecycleState.STREAMING ||
                    stateNow == SessionLifecycleState.FAILED ||
                    stateNow == SessionLifecycleState.DISCONNECTED
                ) {
                    break
                }
                val since = remoteCandidateCursor.get()
                val resp = runCatching { apiClient.getIceCandidates(sessionId, since) }.getOrNull()
                if (resp != null) {
                    for (item in resp.candidates) {
                        val candidate = IceCandidate(item.sdpMid, item.sdpMLineIndex, item.candidate)
                        if (remoteDescriptionSet.get()) {
                            pc.addIceCandidate(candidate)
                        } else {
                            pendingRemoteIce.add(candidate)
                        }
                        if (item.index != null && item.index > remoteCandidateCursor.get()) {
                            remoteCandidateCursor.set(item.index)
                        }
                    }
                    if (resp.nextSince > remoteCandidateCursor.get()) {
                        remoteCandidateCursor.set(resp.nextSince)
                    }
                }
                delay(ICE_POLL_INTERVAL_MS)
            }
        }
    }

    private suspend fun PeerConnection.createOfferSuspend(): SessionDescription =
        suspendCancellableCoroutine { cont ->
            val constraints = MediaConstraints().apply {
                mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveAudio", "true"))
                mandatory.add(MediaConstraints.KeyValuePair("OfferToReceiveVideo", "true"))
            }
            createOffer(object : SdpObserver {
                override fun onCreateSuccess(sdp: SessionDescription?) {
                    if (!cont.isActive) return
                    if (sdp != null) {
                        cont.resume(sdp)
                    } else {
                        cont.resumeWithException(IllegalStateException("createOffer returned null SDP"))
                    }
                }

                override fun onCreateFailure(error: String?) {
                    if (cont.isActive) cont.resumeWithException(IllegalStateException(error ?: "createOffer failed"))
                }

                override fun onSetSuccess() = Unit
                override fun onSetFailure(error: String?) = Unit
            }, constraints)
        }

    private suspend fun PeerConnection.setLocalDescriptionSuspend(sdp: SessionDescription) =
        suspendCancellableCoroutine<Unit> { cont ->
            setLocalDescription(object : SdpObserver {
                override fun onSetSuccess() {
                    if (cont.isActive) cont.resume(Unit)
                }

                override fun onSetFailure(error: String?) {
                    if (cont.isActive) cont.resumeWithException(IllegalStateException(error ?: "setLocalDescription failed"))
                }

                override fun onCreateSuccess(sdp: SessionDescription?) = Unit
                override fun onCreateFailure(error: String?) = Unit
            }, sdp)
        }

    private suspend fun PeerConnection.setRemoteDescriptionSuspend(sdp: SessionDescription) =
        suspendCancellableCoroutine<Unit> { cont ->
            setRemoteDescription(object : SdpObserver {
                override fun onSetSuccess() {
                    if (cont.isActive) cont.resume(Unit)
                }

                override fun onSetFailure(error: String?) {
                    if (cont.isActive) cont.resumeWithException(IllegalStateException(error ?: "setRemoteDescription failed"))
                }

                override fun onCreateSuccess(sdp: SessionDescription?) = Unit
                override fun onCreateFailure(error: String?) = Unit
            }, sdp)
        }
}
