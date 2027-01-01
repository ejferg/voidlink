package com.voidlink.core.audio

import android.media.AudioAttributes
import android.media.AudioFormat

/**
 * Supported multichannel audio layouts for Android TV soundbars & HDMI eARC receivers.
 */
enum class AudioChannelLayout(
    val channelCount: Int,
    val label: String,
    val androidChannelOutMask: Int,
) {
    STEREO(
        channelCount = 2,
        label = "Stereo (2.0)",
        androidChannelOutMask = AudioFormat.CHANNEL_OUT_STEREO,
    ),
    SURROUND_5_1(
        channelCount = 6,
        label = "5.1 Surround (eARC)",
        androidChannelOutMask = AudioFormat.CHANNEL_OUT_5POINT1,
    ),
    SURROUND_7_1(
        channelCount = 8,
        label = "7.1 Surround (eARC)",
        androidChannelOutMask = AudioFormat.CHANNEL_OUT_7POINT1_SURROUND,
    );

    companion object {
        const val SAMPLE_RATE_HZ: Int = 48_000
        const val BYTES_PER_SAMPLE_PCM16: Int = 2

        fun fromChannelCount(channels: Int): AudioChannelLayout = when (channels) {
            8 -> SURROUND_7_1
            6 -> SURROUND_5_1
            else -> STEREO
        }
    }

    /** Bytes per interleaved PCM-16 frame across all channels. */
    val frameSizeBytes: Int
        get() = channelCount * BYTES_PER_SAMPLE_PCM16

    /** Minimum low-latency ring buffer size for `frameDurationMs` (default 20 ms). */
    fun targetBufferBytes(frameDurationMs: Int = 20): Int {
        val frames = (SAMPLE_RATE_HZ * frameDurationMs.coerceIn(5, 80)) / 1000
        return frames * frameSizeBytes
    }
}

object GameAudioAttributesFactory {
    /**
     * Configures `USAGE_GAME` + `CONTENT_TYPE_SONIFICATION` so Android TV routes decoded
     * WebRTC / PCM audio over full-bandwidth HDMI / eARC instead of `VOICE_COMMUNICATION`
     * telephony downmixing.
     */
    fun create(): AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_GAME)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
}

/**
 * Tunes Opus `a=fmtp` lines in WebRTC SDP for 48 kHz low-latency multichannel/stereo game audio.
 */
object OpusSdpTuner {
    private val OPUS_RTPMAP_REGEX = Regex("^a=rtpmap:(\\d+)\\s+opus/48000(?:/(\\d+))?", RegexOption.IGNORE_CASE)
    private val FMTP_REGEX = Regex("^a=fmtp:(\\d+)\\s+(.*)$")

    fun tuneOpusFmtp(sdp: String, layout: AudioChannelLayout): String {
        if (sdp.isEmpty()) return sdp
        val nl = if (sdp.contains("\r\n")) "\r\n" else "\n"
        val lines = sdp.split(nl)
        val opusPts = HashSet<String>()
        var inAudio = false
        for (line in lines) {
            if (line.startsWith("m=")) {
                inAudio = line.startsWith("m=audio")
                continue
            }
            if (!inAudio) continue
            val m = OPUS_RTPMAP_REGEX.find(line)
            if (m != null) opusPts.add(m.groupValues[1])
        }
        if (opusPts.isEmpty()) return sdp

        val requiredParams = linkedMapOf(
            "minptime" to "10",
            "useinbandfec" to "1",
            "usedtx" to "0",
            "maxplaybackrate" to AudioChannelLayout.SAMPLE_RATE_HZ.toString(),
            "stereo" to "1",
            "sprop-stereo" to "1",
            "maxaveragebitrate" to when (layout) {
                AudioChannelLayout.SURROUND_7_1 -> "512000"
                AudioChannelLayout.SURROUND_5_1 -> "384000"
                AudioChannelLayout.STEREO -> "192000"
            },
        )

        inAudio = false
        return lines.joinToString(nl) { line ->
            if (line.startsWith("m=")) {
                inAudio = line.startsWith("m=audio")
                line
            } else if (!inAudio) {
                line
            } else {
                val m = FMTP_REGEX.matchEntire(line)
                if (m != null && m.groupValues[1] in opusPts) {
                    val pt = m.groupValues[1]
                    val merged = LinkedHashMap<String, String>()
                    for (entry in m.groupValues[2].split(';')) {
                        val trimmed = entry.trim()
                        if (trimmed.isEmpty()) continue
                        val eq = trimmed.indexOf('=')
                        if (eq > 0) {
                            merged[trimmed.substring(0, eq).trim().lowercase()] = trimmed.substring(eq + 1).trim()
                        }
                    }
                    for ((k, v) in requiredParams) {
                        merged[k] = v
                    }
                    val rendered = merged.entries.joinToString(";") { "${it.key}=${it.value}" }
                    "a=fmtp:$pt $rendered"
                } else {
                    line
                }
            }
        }
    }
}
