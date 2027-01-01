package com.voidlink.core.webrtc

import com.voidlink.core.network.NetworkBoundaryPolicy
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory

enum class IceCandidateType {
    HOST,
    SRFLX,
    PRFLX,
    RELAY,
    UNKNOWN,
}

data class ParsedIceCandidate(
    val protocol: String,
    val ip: String,
    val port: Int,
    val type: IceCandidateType,
    val isTailscaleCgnat: Boolean,
    val isRfc1918Lan: Boolean,
    val rawSdp: String,
) {
    val isDirectUdp: Boolean
        get() = protocol.equals("udp", ignoreCase = true) && type != IceCandidateType.RELAY
}

enum class IcePathClassification(val label: String) {
    TAILSCALE_DIRECT_UDP("Tailscale Direct P2P"),
    LAN_DIRECT_UDP("LAN Direct"),
    RELAYED("Relay (DERP/TURN)"),
    OTHER("Direct"),
}

/**
 * Parses WebRTC ICE candidate SDP attributes and classifies active candidate pairs for
 * Tailscale WireGuard (`100.64.0.0/10`) direct P2P vs. LAN vs. relay telemetry.
 */
object IceCandidateAnalyzer {
    // RFC 5245 / 8839: [a=]candidate:<foundation> <component> <transport> <priority> <ip> <port> typ <type> ...
    private val CANDIDATE_REGEX = Regex(
        "^(?:a=)?candidate:\\S+\\s+\\d+\\s+(udp|tcp)\\s+\\d+\\s+(\\S+)\\s+(\\d+)\\s+typ\\s+(host|srflx|prflx|relay)\\b",
        RegexOption.IGNORE_CASE,
    )

    fun parse(rawCandidateSdp: String?): ParsedIceCandidate? {
        if (rawCandidateSdp.isNullOrBlank()) return null
        val match = CANDIDATE_REGEX.find(rawCandidateSdp.trim()) ?: return null
        val proto = match.groupValues[1].lowercase()
        val ip = match.groupValues[2]
        val port = match.groupValues[3].toIntOrNull() ?: return null
        val type = when (match.groupValues[4].lowercase()) {
            "host" -> IceCandidateType.HOST
            "srflx" -> IceCandidateType.SRFLX
            "prflx" -> IceCandidateType.PRFLX
            "relay" -> IceCandidateType.RELAY
            else -> IceCandidateType.UNKNOWN
        }
        return ParsedIceCandidate(
            protocol = proto,
            ip = ip,
            port = port,
            type = type,
            isTailscaleCgnat = NetworkBoundaryPolicy.isTailscaleCgnatIpv4(ip),
            isRfc1918Lan = NetworkBoundaryPolicy.isRfc1918PrivateIpv4(ip),
            rawSdp = rawCandidateSdp.trim(),
        )
    }

    fun classifyPair(localSdp: String?, remoteSdp: String?): ActiveIcePairInfo {
        val local = parse(localSdp)
        val remote = parse(remoteSdp)
        val isRelay = local?.type == IceCandidateType.RELAY || remote?.type == IceCandidateType.RELAY
        val isTailscaleDirect = !isRelay &&
            (local?.isTailscaleCgnat == true || remote?.isTailscaleCgnat == true) &&
            (local?.protocol == "udp" || remote?.protocol == "udp")
        val isLanDirect = !isRelay && !isTailscaleDirect &&
            (local?.isRfc1918Lan == true || remote?.isRfc1918Lan == true)

        val classification = when {
            isRelay -> IcePathClassification.RELAYED
            isTailscaleDirect -> IcePathClassification.TAILSCALE_DIRECT_UDP
            isLanDirect -> IcePathClassification.LAN_DIRECT_UDP
            else -> IcePathClassification.OTHER
        }

        val summary = buildString {
            val localIp = local?.ip ?: "?"
            val remoteIp = remote?.ip ?: "?"
            append("$localIp ↔ $remoteIp (${classification.label})")
        }

        return ActiveIcePairInfo(
            localCandidate = localSdp.orEmpty(),
            remoteCandidate = remoteSdp.orEmpty(),
            localIp = local?.ip.orEmpty(),
            remoteIp = remote?.ip.orEmpty(),
            classification = classification,
            isTailscaleDirect = isTailscaleDirect,
            isRelay = isRelay,
            summaryLabel = summary,
        )
    }

    /**
     * Builds [PeerConnectionFactory.Options] enforcing `networkIgnoreMask = 0` so Android
     * VPN/TUN interfaces (`tun0` / `100.64.0.0/10`) gather direct WireGuard UDP host
     * candidates instead of being silently skipped.
     */
    fun createTailscaleAwareFactoryOptions(): PeerConnectionFactory.Options =
        PeerConnectionFactory.Options().apply {
            networkIgnoreMask = WebRtcDefaults.NETWORK_IGNORE_MASK_NONE
        }

    /**
     * Builds [PeerConnection.RTCConfiguration] tuned for direct LAN & Tailscale WireGuard UDP
     * streaming with continual gathering and low-latency audio/video transport flags.
     */
    fun createRtcConfiguration(
        iceServers: List<PeerConnection.IceServer>,
    ): PeerConnection.RTCConfiguration = PeerConnection.RTCConfiguration(iceServers).apply {
        sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE
        rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE
        iceTransportsType = PeerConnection.IceTransportsType.ALL
        continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        enableCpuOveruseDetection = false
        suspendBelowMinBitrate = false
        audioJitterBufferFastAccelerate = true
    }
}
