package com.voidlink.core.api

import com.voidlink.core.model.VideoCodec
import com.voidlink.core.model.VideoPacingMode
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
data class VibepolloScopeRule(
    val path: String,
    val methods: List<String>,
)

/**
 * Least-privilege Vibepollo API token scopes required by VoidLink clients
 * (exact mirror of `VIBEPOLLO_CLIENT_SCOPES` in `apps/bridge/vibepollo-lan-bridge.mjs`).
 */
val VIBEPOLLO_CLIENT_SCOPES: List<VibepolloScopeRule> = listOf(
    VibepolloScopeRule("/api/apps", listOf("GET")),
    VibepolloScopeRule("/api/apps/([^/]+)/cover", listOf("GET")),
    VibepolloScopeRule("/api/apps/([A-Fa-f0-9-]+)/cover", listOf("GET")),
    VibepolloScopeRule("/api/apps/close", listOf("POST")),
    VibepolloScopeRule("/api/session/status", listOf("GET")),
    VibepolloScopeRule("/api/host/info", listOf("GET")),
    VibepolloScopeRule("/api/restart", listOf("POST")),
    VibepolloScopeRule("/api/webrtc/capabilities", listOf("GET")),
    VibepolloScopeRule("/api/webrtc/sessions", listOf("GET", "POST")),
    VibepolloScopeRule("/api/webrtc/sessions/([A-Fa-f0-9-]+)", listOf("GET", "DELETE")),
    VibepolloScopeRule("/api/webrtc/sessions/([A-Fa-f0-9-]+)/offer", listOf("POST")),
    VibepolloScopeRule("/api/webrtc/sessions/([A-Fa-f0-9-]+)/answer", listOf("GET")),
    VibepolloScopeRule("/api/webrtc/sessions/([A-Fa-f0-9-]+)/ice", listOf("GET", "POST")),
    VibepolloScopeRule("/api/webrtc/sessions/([A-Fa-f0-9-]+)/ice/stream", listOf("GET")),
)

@Serializable
data class MintTokenRequest(
    val scopes: List<VibepolloScopeRule> = VIBEPOLLO_CLIENT_SCOPES,
)

@Serializable
data class MintTokenResponse(
    val token: String? = null,
    val error: String? = null,
)

@Serializable
data class CsrfTokenResponse(
    @SerialName("csrf_token") val csrfToken: String = "",
)

@Serializable
data class RawCodecCapability(
    val supported: Boolean = false,
    val hdr: Boolean = false,
)

@Serializable
data class RawAvailability(
    val state: String = "ready",
    val reason: String = "",
)

@Serializable
data class RawCapabilityLimits(
    @SerialName("min_bitrate_kbps") val minBitrateKbps: Int = 0,
    @SerialName("max_bitrate_kbps") val maxBitrateKbps: Int = 150_000,
    @SerialName("min_dimension") val minDimension: Int = 64,
    @SerialName("max_dimension") val maxDimension: Int = 16_384,
    @SerialName("min_fps") val minFps: Int = 1,
    @SerialName("max_fps") val maxFps: Int = 120,
)

@Serializable
data class RawVibepolloCapabilities(
    val enabled: Boolean = true,
    val availability: RawAvailability = RawAvailability(),
    @SerialName("hdr_policy") val hdrPolicy: String = "automatic",
    @SerialName("hdr_policy_allows") val hdrPolicyAllows: Boolean = true,
    val codecs: Map<String, RawCodecCapability> = emptyMap(),
    val limits: RawCapabilityLimits = RawCapabilityLimits(),
)

data class HostCapabilities(
    val enabled: Boolean,
    val availabilityState: String,
    val availabilityReason: String,
    val hdrPolicyAllows: Boolean,
    val codecs: Map<VideoCodec, RawCodecCapability>,
    val supportedCodecs: List<VideoCodec>,
    val hdrCodecs: List<VideoCodec>,
    val minBitrateKbps: Int,
    val maxBitrateKbps: Int,
    val maxFps: Int,
) {
    /** Returns a human-readable error if the host WebRTC stack is not ready, or `null` when ready. */
    fun readinessError(): String? {
        if (!enabled) {
            return availabilityReason.ifBlank { "Native WebRTC is disabled on this Vibepollo host." }
        }
        if (availabilityState.isNotBlank() && !availabilityState.equals("ready", ignoreCase = true)) {
            return availabilityReason.ifBlank {
                "Vibepollo WebRTC is not ready (state: $availabilityState)."
            }
        }
        return null
    }

    companion object {
        fun normalize(raw: RawVibepolloCapabilities): HostCapabilities {
            val h264Raw = raw.codecs["h264"]
            val h264Supported = h264Raw == null || h264Raw.supported
            val h264Hdr = h264Supported && (h264Raw?.hdr == true) && raw.hdrPolicyAllows

            val hevcRaw = raw.codecs["hevc"] ?: raw.codecs["h265"]
            val hevcSupported = hevcRaw?.supported == true
            val hevcHdr = hevcSupported && (hevcRaw?.hdr == true) && raw.hdrPolicyAllows

            val av1Raw = raw.codecs["av1"]
            val av1Supported = av1Raw?.supported == true
            val av1Hdr = av1Supported && (av1Raw?.hdr == true) && raw.hdrPolicyAllows

            val map = linkedMapOf(
                VideoCodec.H264 to RawCodecCapability(h264Supported, h264Hdr),
                VideoCodec.HEVC to RawCodecCapability(hevcSupported, hevcHdr),
                VideoCodec.AV1 to RawCodecCapability(av1Supported, av1Hdr),
            )
            val supported = map.entries.filter { it.value.supported }.map { it.key }
                .ifEmpty { listOf(VideoCodec.H264) }
            val hdr = map.entries.filter { it.value.supported && it.value.hdr }.map { it.key }

            return HostCapabilities(
                enabled = raw.enabled,
                availabilityState = raw.availability.state.trim().ifEmpty { "ready" },
                availabilityReason = raw.availability.reason.trim(),
                hdrPolicyAllows = raw.hdrPolicyAllows,
                codecs = map,
                supportedCodecs = supported,
                hdrCodecs = hdr,
                minBitrateKbps = raw.limits.minBitrateKbps.coerceAtLeast(0),
                maxBitrateKbps = raw.limits.maxBitrateKbps.coerceAtLeast(10_000),
                maxFps = raw.limits.maxFps.coerceAtLeast(30),
            )
        }
    }
}

@Serializable
data class RawVibepolloAppEntry(
    val id: String? = null,
    val uuid: String = "",
    val name: String = "",
    @SerialName("remote-session") val remoteSession: String = "",
    @SerialName("virtual-display") val virtualDisplay: Boolean = false,
    @SerialName("image-path") val imagePath: String = "",
    @SerialName("image-version") val imageVersion: String = "",
    @SerialName("cover-version") val coverVersion: String = "",
)

@Serializable
data class RawVibepolloAppsPayload(
    val apps: List<RawVibepolloAppEntry> = emptyList(),
    @SerialName("current_app") val currentApp: String = "",
)

@Serializable
data class SessionStatus(
    val activeSessions: Int = 0,
    val appRunning: Boolean = false,
    val appName: String = "",
    val paused: Boolean = false,
)

data class RemoteApp(
    val id: String,
    val uuid: String,
    val index: Int,
    val title: String,
    val running: Boolean = false,
    val paused: Boolean = false,
    val remoteSession: String = "",
    val virtualDisplay: Boolean = false,
    val coverVersion: String = "",
    val artworkAvailable: Boolean = false,
)

data class RemoteAppsSnapshot(
    val apps: List<RemoteApp>,
    val runningAppId: String?,
    val currentAppUuid: String,
    val sessionStatus: SessionStatus,
)

@Serializable
data class CreateWebRtcSessionRequest(
    @SerialName("app_id") val appId: Int,
    val resume: Boolean = false,
    val width: Int = 3840,
    val height: Int = 2160,
    val fps: Int = 60,
    val codec: String = VideoCodec.HEVC.wireName,
    @SerialName("bitrate_kbps") val bitrateKbps: Int = 100_000,
    val hdr: Boolean = true,
    val encoded: Boolean = true,
    val video: Boolean = true,
    val audio: Boolean = true,
    @SerialName("audio_channels") val audioChannels: Int = 6,
    @SerialName("audio_codec") val audioCodec: String = "opus",
    @SerialName("host_audio") val hostAudio: Boolean = false,
    @SerialName("video_pacing_mode") val videoPacingMode: String = VideoPacingMode.LATENCY.wireName,
    @SerialName("video_max_frame_age_ms") val videoMaxFrameAgeMs: Int = 16,
    @SerialName("client_uuid") val clientUuid: String? = null,
)

@Serializable
data class WebRtcSessionDescriptor(
    val id: String,
)

@Serializable
data class IceServerDto(
    val urls: List<String> = emptyList(),
    val username: String? = null,
    val credential: String? = null,
)

@Serializable
data class CreateWebRtcSessionResponse(
    val session: WebRtcSessionDescriptor? = null,
    @SerialName("ice_servers") val iceServers: List<IceServerDto> = emptyList(),
    val error: String? = null,
)

@Serializable
data class WebRtcOfferRequest(
    val type: String = "offer",
    val sdp: String,
)

@Serializable
data class WebRtcAnswerResponse(
    @SerialName("answer_ready") val answerReady: Boolean = false,
    val type: String = "answer",
    val sdp: String? = null,
    val error: String? = null,
)

@Serializable
data class IceCandidateDto(
    val candidate: String,
    val sdpMid: String = "",
    val sdpMLineIndex: Int = -1,
    val index: Int? = null,
)

@Serializable
data class PostIceCandidatesRequest(
    val candidates: List<IceCandidateDto>,
)

@Serializable
data class GetIceCandidatesResponse(
    val status: Boolean = true,
    val candidates: List<IceCandidateDto> = emptyList(),
    @SerialName("next_since") val nextSince: Int = 0,
)

@Serializable
internal data class VibepolloErrorEnvelope(
    val error: String? = null,
    val message: String? = null,
)
