package com.voidlink.core.webrtc

/**
 * Pure Kotlin port of `packages/core/src/sdp.ts` with Android Local GigE bitrate headroom
 * (up to `150_000` kbps) and HEVC Main10 (`profile-id=2`, `tier-flag=0`) preservation.
 */
object SdpMunger {
    const val PLAYOUT_DELAY_URI: String =
        "http://www.webrtc.org/experiments/rtp-hdrext/playout-delay"

    private const val AUDIO_STREAM_SUFFIX = "-audio"
    private val RTPMAP_REGEX = Regex("^a=rtpmap:(\\d+)\\s+([A-Za-z0-9-]+)/90000", RegexOption.IGNORE_CASE)
    private val FMTP_REGEX = Regex("^a=fmtp:(\\d+)\\s+(.*)$")
    private val BANDWIDTH_REGEX = Regex("^b=(?:AS|TIAS):", RegexOption.IGNORE_CASE)
    private val GOOGLE_BITRATE_REGEX = Regex("^x-google-(?:max|start|min)-bitrate=", RegexOption.IGNORE_CASE)
    private val H264_PROFILE_LEVEL_REGEX = Regex("\\bprofile-level-id=([0-9a-f]{4})([0-9a-f]{2})\\b", RegexOption.IGNORE_CASE)
    private val TIER_FLAG_ONE_REGEX = Regex("\\btier-flag=1\\b", RegexOption.IGNORE_CASE)
    private val EXTMAP_REGEX = Regex("^a=extmap:\\d+(?:/\\w+)?\\s+(\\S+)")
    private val MSID_REGEX = Regex("^(a=msid:)(\\S+)")
    private val SSRC_MSID_REGEX = Regex("^(a=ssrc:\\d+ msid:)(\\S+)")

    fun parseFmtpParam(fmtp: String?, key: String): String? {
        if (fmtp.isNullOrBlank()) return null
        val prefix = "${key.lowercase()}="
        for (part in fmtp.split(';')) {
            val trimmed = part.trim()
            if (trimmed.lowercase().startsWith(prefix)) {
                return trimmed.substring(prefix.length).trim()
            }
        }
        return null
    }

    fun isHevcMain10(fmtp: String?): Boolean {
        val profileId = parseFmtpParam(fmtp, "profile-id")?.toIntOrNull() ?: 1
        val profileSpace = parseFmtpParam(fmtp, "profile-space")?.toIntOrNull() ?: 0
        return profileSpace == 0 && profileId == 2
    }

    fun ensureH264LevelForResolution(params: String, width: Int): String {
        if (width < 2560) return params
        return H264_PROFILE_LEVEL_REGEX.replace(params) { match ->
            val prefix = match.groupValues[1]
            val levelVal = match.groupValues[2].toIntOrNull(16) ?: return@replace match.value
            if (levelVal >= 0x33) match.value else "profile-level-id=${prefix}33"
        }
    }

    /**
     * Rewrites `tier-flag=1` -> `tier-flag=0` on H265/HEVC `a=fmtp` lines while preserving
     * `profile-id=2` (Main10 HDR10).
     */
    fun enforceHevcMainTier(sdp: String): String {
        if (sdp.isEmpty()) return sdp
        val nl = if (sdp.contains("\r\n")) "\r\n" else "\n"
        val lines = sdp.split(nl)
        val hevcPts = HashSet<String>()
        var inVideo = false
        for (line in lines) {
            if (line.startsWith("m=")) {
                inVideo = line.startsWith("m=video")
                continue
            }
            if (!inVideo) continue
            val m = RTPMAP_REGEX.find(line) ?: continue
            val codec = m.groupValues[2].uppercase()
            if (codec == "H265" || codec == "HEVC") {
                hevcPts.add(m.groupValues[1])
            }
        }
        if (hevcPts.isEmpty()) return sdp

        inVideo = false
        return lines.joinToString(nl) { line ->
            if (line.startsWith("m=")) {
                inVideo = line.startsWith("m=video")
                line
            } else if (!inVideo) {
                line
            } else {
                val m = FMTP_REGEX.matchEntire(line)
                if (m != null && m.groupValues[1] in hevcPts) {
                    "a=fmtp:${m.groupValues[1]} ${TIER_FLAG_ONE_REGEX.replace(m.groupValues[2], "tier-flag=0")}"
                } else {
                    line
                }
            }
        }
    }

    /**
     * Sets `b=AS:<maxKbps>`, `b=TIAS:<maxBps>`, and `x-google-max/start/min-bitrate` (100%/85%/70%)
     * on H264/H265/HEVC/AV1 video fmtp lines so WebRTC congestion control does not collapse on
     * static/dark scenes. Supports up to `150_000` kbps for Android Local GigE profiles.
     */
    fun applyVideoBitrateFloor(
        sdp: String,
        targetBitrateKbps: Int,
        width: Int = 3840,
    ): String {
        if (sdp.isEmpty() || targetBitrateKbps <= 0) return sdp
        val maxKbps = targetBitrateKbps.coerceIn(5_000, 150_000)
        val maxBps = maxKbps.toLong() * 1_000L
        val startKbps = (maxKbps * 0.85).toInt().coerceAtLeast(4_000)
        val minKbps = (maxKbps * 0.70).toInt().coerceAtLeast(3_500)

        val nl = if (sdp.contains("\r\n")) "\r\n" else "\n"
        val hadTrailingNl = sdp.endsWith(nl)
        val rawLines = (if (hadTrailingNl) sdp.dropLast(nl.length) else sdp).split(nl)

        val h264Pts = HashSet<String>()
        val videoCodecPts = HashSet<String>()
        var inVideo = false
        for (line in rawLines) {
            if (line.startsWith("m=")) {
                inVideo = line.startsWith("m=video")
                continue
            }
            if (!inVideo) continue
            val m = RTPMAP_REGEX.find(line) ?: continue
            val pt = m.groupValues[1]
            when (m.groupValues[2].uppercase()) {
                "H264" -> {
                    h264Pts.add(pt)
                    videoCodecPts.add(pt)
                }

                "H265", "HEVC", "AV1" -> videoCodecPts.add(pt)
            }
        }

        val out = ArrayList<String>(rawLines.size + 4)
        inVideo = false
        var insertedBandwidth = false

        fun pushBandwidth() {
            if (insertedBandwidth) return
            insertedBandwidth = true
            out.add("b=AS:$maxKbps")
            out.add("b=TIAS:$maxBps")
        }

        for (line in rawLines) {
            if (line.startsWith("m=")) {
                inVideo = line.startsWith("m=video")
                insertedBandwidth = false
                out.add(line)
                continue
            }
            if (!inVideo) {
                out.add(line)
                continue
            }
            if (BANDWIDTH_REGEX.containsMatchIn(line)) {
                pushBandwidth()
                continue
            }
            if (line.startsWith("c=")) {
                out.add(line)
                pushBandwidth()
                continue
            }
            if (!insertedBandwidth && line.startsWith("a=")) {
                pushBandwidth()
            }

            val fmtpMatch = FMTP_REGEX.matchEntire(line)
            if (fmtpMatch != null && fmtpMatch.groupValues[1] in videoCodecPts) {
                val pt = fmtpMatch.groupValues[1]
                var params = fmtpMatch.groupValues[2]
                    .split(';')
                    .map { it.trim() }
                    .filter { it.isNotEmpty() && !GOOGLE_BITRATE_REGEX.containsMatchIn(it) }
                    .joinToString(";")
                if (pt in h264Pts) {
                    params = ensureH264LevelForResolution(params, width)
                }
                val hints = "x-google-max-bitrate=$maxKbps;x-google-start-bitrate=$startKbps;x-google-min-bitrate=$minKbps"
                val merged = if (params.isNotEmpty()) "$params;$hints" else hints
                out.add("a=fmtp:$pt $merged")
                continue
            }
            out.add(line)
        }
        return out.joinToString(nl) + if (hadTrailingNl) nl else ""
    }

    /** Separates audio `msid` so audio jitter buffers never hold video frame presentation. */
    fun separateAudioSync(sdp: String): String {
        if (sdp.isEmpty()) return sdp
        val nl = if (sdp.contains("\r\n")) "\r\n" else "\n"
        var inAudio = false
        return sdp.split(nl).joinToString(nl) { line ->
            if (line.startsWith("m=")) {
                inAudio = line.startsWith("m=audio")
                line
            } else if (!inAudio) {
                line
            } else {
                var updated = MSID_REGEX.replace(line) { m ->
                    val id = m.groupValues[2]
                    if (id == "-" || id.endsWith(AUDIO_STREAM_SUFFIX)) m.value
                    else "${m.groupValues[1]}$id$AUDIO_STREAM_SUFFIX"
                }
                updated = SSRC_MSID_REGEX.replace(updated) { m ->
                    val id = m.groupValues[2]
                    if (id == "-" || id.endsWith(AUDIO_STREAM_SUFFIX)) m.value
                    else "${m.groupValues[1]}$id$AUDIO_STREAM_SUFFIX"
                }
                updated
            }
        }
    }

    /** Strips `playout-delay` RTP header extension (used only in `smoothness` pacing mode). */
    fun declinePlayoutDelay(sdp: String): String {
        if (sdp.isEmpty()) return sdp
        val nl = if (sdp.contains("\r\n")) "\r\n" else "\n"
        return sdp.split(nl).filterNot { line ->
            val m = EXTMAP_REGEX.find(line)
            m != null && m.groupValues[1] == PLAYOUT_DELAY_URI
        }.joinToString(nl)
    }

    fun hasPlayoutDelayExtension(sdp: String): Boolean = sdp.contains(PLAYOUT_DELAY_URI)
}
