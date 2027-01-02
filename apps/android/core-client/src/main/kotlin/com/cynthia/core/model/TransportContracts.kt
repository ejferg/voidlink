package com.cynthia.core.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
enum class VideoCodec(val wireName: String) {
    @SerialName("h264")
    H264("h264"),

    @SerialName("hevc")
    HEVC("hevc"),

    @SerialName("av1")
    AV1("av1"),
}

@Serializable
enum class VideoPacingMode(val wireName: String) {
    @SerialName("latency")
    LATENCY("latency"),

    @SerialName("balanced")
    BALANCED("balanced"),

    @SerialName("smoothness")
    SMOOTHNESS("smoothness"),
}

@Serializable
enum class StreamProfileType {
    LOCAL_GIGE,
    REMOTE_TAILSCALE_WAN,
}

data class StreamProfilePreset(
    val type: StreamProfileType,
    val label: String,
    val minBitrateKbps: Int,
    val defaultBitrateKbps: Int,
    val maxBitrateKbps: Int,
    val pacingMode: VideoPacingMode,
    val mtuBytes: Int,
) {
    companion object {
        val LocalGigE = StreamProfilePreset(
            type = StreamProfileType.LOCAL_GIGE,
            label = "Local GigE",
            minBitrateKbps = 80_000,
            defaultBitrateKbps = 100_000,
            maxBitrateKbps = 150_000,
            pacingMode = VideoPacingMode.LATENCY,
            mtuBytes = 1500,
        )

        val RemoteTailscaleWan = StreamProfilePreset(
            type = StreamProfileType.REMOTE_TAILSCALE_WAN,
            label = "Remote Tailscale WAN",
            minBitrateKbps = 25_000,
            defaultBitrateKbps = 35_000,
            maxBitrateKbps = 55_000,
            pacingMode = VideoPacingMode.BALANCED,
            mtuBytes = 1280,
        )

        fun forType(type: StreamProfileType): StreamProfilePreset = when (type) {
            StreamProfileType.LOCAL_GIGE -> LocalGigE
            StreamProfileType.REMOTE_TAILSCALE_WAN -> RemoteTailscaleWan
        }
    }
}

@Serializable
data class HostProfile(
    val id: String,
    val name: String,
    val hostAddress: String,
    val vibepolloPort: Int = DEFAULT_VIBEPOLLO_PORT,
    val bridgePort: Int = DEFAULT_BRIDGE_PORT,
    val pinnedCertSha256: String? = null,
    val profileType: StreamProfileType = StreamProfileType.LOCAL_GIGE,
    val macAddress: String? = null,
) {
    companion object {
        const val DEFAULT_VIBEPOLLO_PORT: Int = 47990
        const val DEFAULT_BRIDGE_PORT: Int = 47991
    }
}

@Serializable
data class StreamConfig(
    val width: Int = 3840,
    val height: Int = 2160,
    val fps: Int = 60,
    val codec: VideoCodec = VideoCodec.HEVC,
    val hdr: Boolean = true,
    val bitrateKbps: Int = StreamProfilePreset.LocalGigE.defaultBitrateKbps,
    val pacingMode: VideoPacingMode = VideoPacingMode.LATENCY,
    val mtuBytes: Int = StreamProfilePreset.LocalGigE.mtuBytes,
    val audioChannels: Int = 6,
    val playAudioOnPc: Boolean = false,
)
