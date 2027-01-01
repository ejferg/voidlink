package com.voidlink.core.webrtc

import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.os.Build
import com.voidlink.core.model.VideoCodec
import org.webrtc.VideoCodecInfo

/**
 * Metadata describing a verified hardware-only Android `MediaCodec` video decoder.
 */
data class HardwareDecoderDescriptor(
    val codecName: String,
    val mimeType: String,
    val videoCodec: VideoCodec,
    val supportsMain10Hdr10: Boolean,
    val supportsLowLatency: Boolean,
)

/**
 * Pure policy & Android `MediaCodecList` inspector for selecting zero-copy hardware decoders
 * (strictly excluding software codecs like `OMX.google.*` or `c2.android.*`).
 */
object HardwareCodecCatalog {
    const val MIME_HEVC: String = MediaFormat.MIMETYPE_VIDEO_HEVC // "video/hevc"
    const val MIME_H264: String = MediaFormat.MIMETYPE_VIDEO_AVC // "video/avc"
    const val MIME_AV1: String = "video/av01"

    private val SOFTWARE_PREFIXES = listOf(
        "omx.google.",
        "c2.android.",
        "omx.ffmpeg.",
        "omx.sec.hevc.sw.",
        "omx.sec.avc.sw.",
        "av.codec.",
    )

    fun isSoftwareCodecName(name: String): Boolean {
        val lower = name.trim().lowercase()
        return SOFTWARE_PREFIXES.any { lower.startsWith(it) } ||
            lower.contains(".sw.") ||
            lower.endsWith(".sw")
    }

    fun mimeTypeFor(codec: VideoCodec): String = when (codec) {
        VideoCodec.HEVC -> MIME_HEVC
        VideoCodec.H264 -> MIME_H264
        VideoCodec.AV1 -> MIME_AV1
    }

    fun videoCodecForWebRtcName(name: String): VideoCodec? = when (name.trim().uppercase()) {
        "H265", "HEVC" -> VideoCodec.HEVC
        "H264", "AVC" -> VideoCodec.H264
        "AV1", "AV1X" -> VideoCodec.AV1
        else -> null
    }

    fun isMain10Params(params: Map<String, String>?): Boolean {
        if (params.isNullOrEmpty()) return false
        val profileId = params.entries.firstOrNull { it.key.equals("profile-id", ignoreCase = true) }
            ?.value?.trim()?.toIntOrNull() ?: 1
        val profileSpace = params.entries.firstOrNull { it.key.equals("profile-space", ignoreCase = true) }
            ?.value?.trim()?.toIntOrNull() ?: 0
        return profileSpace == 0 && profileId == 2
    }

    /**
     * Builds the ordered list of [VideoCodecInfo] entries advertised by
     * [ZeroCopyVideoDecoderFactory.getSupportedCodecs].
     *
     * Advertises HEVC Main10 (`profile-id=2`, `tier-flag=0`) ahead of HEVC Main (`profile-id=1`)
     * when hardware Main10 HDR10 decode is available, ensuring 10-bit PQ HDR10 negotiation.
     */
    fun buildAdvertisedWebRtcCodecs(
        descriptors: List<HardwareDecoderDescriptor>,
        preferHdr10Hevc: Boolean = true,
    ): List<VideoCodecInfo> {
        val out = ArrayList<VideoCodecInfo>()
        val hevc = descriptors.firstOrNull { it.videoCodec == VideoCodec.HEVC }
        val h264 = descriptors.firstOrNull { it.videoCodec == VideoCodec.H264 }
        val av1 = descriptors.firstOrNull { it.videoCodec == VideoCodec.AV1 }

        if (hevc != null) {
            val main10Info = VideoCodecInfo(
                "H265",
                mapOf(
                    "profile-id" to "2",
                    "tier-flag" to "0",
                    "level-id" to "153",
                    "tx-mode" to "SRST",
                ),
                emptyList(),
            )
            val main8Info = VideoCodecInfo(
                "H265",
                mapOf(
                    "profile-id" to "1",
                    "tier-flag" to "0",
                    "level-id" to "153",
                    "tx-mode" to "SRST",
                ),
                emptyList(),
            )
            if (hevc.supportsMain10Hdr10 && preferHdr10Hevc) {
                out.add(main10Info)
                out.add(main8Info)
            } else {
                out.add(main8Info)
                if (hevc.supportsMain10Hdr10) {
                    out.add(main10Info)
                }
            }
        }

        if (av1 != null) {
            out.add(
                VideoCodecInfo(
                    "AV1",
                    mapOf("profile" to "0", "level-idx" to "13", "tier" to "0"),
                    emptyList(),
                )
            )
        }

        if (h264 != null) {
            out.add(
                VideoCodecInfo(
                    "H264",
                    mapOf(
                        VideoCodecInfo.H264_FMTP_LEVEL_ASYMMETRY_ALLOWED to "1",
                        VideoCodecInfo.H264_FMTP_PACKETIZATION_MODE to "1",
                        VideoCodecInfo.H264_FMTP_PROFILE_LEVEL_ID to "640033",
                    ),
                    emptyList(),
                )
            )
            out.add(
                VideoCodecInfo(
                    "H264",
                    mapOf(
                        VideoCodecInfo.H264_FMTP_LEVEL_ASYMMETRY_ALLOWED to "1",
                        VideoCodecInfo.H264_FMTP_PACKETIZATION_MODE to "1",
                        VideoCodecInfo.H264_FMTP_PROFILE_LEVEL_ID to "42e033",
                    ),
                    emptyList(),
                )
            )
        }

        return out
    }

    /**
     * Discovers hardware-accelerated video decoders on the current Android device.
     */
    fun discoverHardwareDecoders(): List<HardwareDecoderDescriptor> {
        val list = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        val discovered = LinkedHashMap<VideoCodec, HardwareDecoderDescriptor>()

        for (info in list) {
            if (info.isEncoder) continue
            if (isSoftwareCodecName(info.name)) continue
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                if (info.isSoftwareOnly || !info.isHardwareAccelerated) continue
            }

            for (mime in info.supportedTypes) {
                val videoCodec = when {
                    mime.equals(MIME_HEVC, ignoreCase = true) -> VideoCodec.HEVC
                    mime.equals(MIME_H264, ignoreCase = true) -> VideoCodec.H264
                    mime.equals(MIME_AV1, ignoreCase = true) -> VideoCodec.AV1
                    else -> null
                } ?: continue

                val caps = runCatching { info.getCapabilitiesForType(mime) }.getOrNull() ?: continue
                val main10 = when (videoCodec) {
                    VideoCodec.HEVC -> caps.profileLevels.any { pl ->
                        pl.profile == MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10 ||
                            pl.profile == MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10HDR10 ||
                            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                                pl.profile == MediaCodecInfo.CodecProfileLevel.HEVCProfileMain10HDR10Plus)
                    }

                    VideoCodec.AV1 -> Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                        caps.profileLevels.any { pl ->
                            pl.profile == MediaCodecInfo.CodecProfileLevel.AV1ProfileMain10 ||
                                pl.profile == MediaCodecInfo.CodecProfileLevel.AV1ProfileMain10HDR10 ||
                                pl.profile == MediaCodecInfo.CodecProfileLevel.AV1ProfileMain10HDR10Plus
                        }

                    VideoCodec.H264 -> false
                }
                val lowLatency = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                    caps.isFeatureSupported(MediaCodecInfo.CodecCapabilities.FEATURE_LowLatency)

                val candidate = HardwareDecoderDescriptor(
                    codecName = info.name,
                    mimeType = mime,
                    videoCodec = videoCodec,
                    supportsMain10Hdr10 = main10,
                    supportsLowLatency = lowLatency,
                )

                val existing = discovered[videoCodec]
                if (existing == null ||
                    (!existing.supportsMain10Hdr10 && candidate.supportsMain10Hdr10) ||
                    (!existing.supportsLowLatency && candidate.supportsLowLatency)
                ) {
                    discovered[videoCodec] = candidate
                }
            }
        }
        return discovered.values.toList()
    }
}
