package com.cynthia.core.webrtc

import android.media.MediaCodec
import android.media.MediaFormat
import android.os.Build
import android.os.Process
import android.view.Surface
import com.cynthia.core.model.VideoCodec
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.webrtc.EncodedImage
import org.webrtc.VideoCodecInfo
import org.webrtc.VideoCodecStatus
import org.webrtc.VideoDecoder
import org.webrtc.VideoDecoderFactory
import java.util.ArrayDeque
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Live hardware decode telemetry updated by [ZeroCopySurfaceVideoDecoder] without
 * per-frame allocations on the hot decode path.
 */
data class HardwareDecoderTelemetry(
    val codecName: String = "",
    val mimeType: String = "",
    val hdr10Active: Boolean = false,
    val lowLatencyEnabled: Boolean = false,
    val outputWidth: Int = 0,
    val outputHeight: Int = 0,
    val framesDecoded: Long = 0L,
    val framesDropped: Long = 0L,
    val lastDecodeTimeMs: Double = 0.0,
    val avgDecodeTimeMs: Double = 0.0,
)

/**
 * Custom [VideoDecoderFactory] producing zero-copy `MediaCodec` decoders bound directly
 * to a hardware overlay `SurfaceView.holder.surface`.
 *
 * Strictly bypasses `SurfaceTextureHelper` / `EglRenderer` / `SurfaceViewRenderer` 8-bit RGB
 * shaders so 10-bit BT.2020 PQ HDR10 metadata hits `SurfaceFlinger`/HDMI untouched.
 */
class ZeroCopyVideoDecoderFactory(
    private val surfaceProvider: HardwareVideoSurfaceProvider,
    private val preferHdr10Hevc: Boolean = true,
    private val descriptorsProvider: () -> List<HardwareDecoderDescriptor> = {
        HardwareCodecCatalog.discoverHardwareDecoders()
    },
    private val onTelemetry: ((HardwareDecoderTelemetry) -> Unit)? = null,
) : VideoDecoderFactory {

    private val cachedDescriptors: List<HardwareDecoderDescriptor> by lazy {
        descriptorsProvider()
    }

    private val _telemetry = MutableStateFlow(HardwareDecoderTelemetry())
    val telemetry: StateFlow<HardwareDecoderTelemetry> = _telemetry.asStateFlow()

    override fun getSupportedCodecs(): Array<VideoCodecInfo> =
        HardwareCodecCatalog.buildAdvertisedWebRtcCodecs(cachedDescriptors, preferHdr10Hevc)
            .toTypedArray()

    override fun createDecoder(codecInfo: VideoCodecInfo?): VideoDecoder? {
        val info = codecInfo ?: return null
        val name = info.name ?: return null
        val videoCodec = HardwareCodecCatalog.videoCodecForWebRtcName(name) ?: return null
        val descriptor = cachedDescriptors.firstOrNull { it.videoCodec == videoCodec } ?: return null
        val wantsHdr10 = when (videoCodec) {
            VideoCodec.HEVC -> descriptor.supportsMain10Hdr10 &&
                HardwareCodecCatalog.isMain10Params(info.params)

            VideoCodec.AV1 -> descriptor.supportsMain10Hdr10 && preferHdr10Hevc
            VideoCodec.H264 -> false
        }

        return ZeroCopySurfaceVideoDecoder(
            descriptor = descriptor,
            hdr10Expected = wantsHdr10,
            surfaceProvider = surfaceProvider,
            onTelemetry = { snap ->
                _telemetry.value = snap
                onTelemetry?.invoke(snap)
            },
        )
    }
}

/**
 * Pure format builder extracted for unit-testable `MediaFormat` configuration verification.
 */
object ZeroCopyMediaFormatBuilder {
    fun buildFormat(
        mimeType: String,
        width: Int,
        height: Int,
        hdr10: Boolean,
        apiLevel: Int = Build.VERSION.SDK_INT,
        supportsLowLatency: Boolean = true,
    ): MediaFormat = MediaFormat.createVideoFormat(
        mimeType,
        width.coerceAtLeast(64),
        height.coerceAtLeast(64),
    ).apply {
        // Real-time priority & maximum operating rate hint prevent TV SoCs from batching frames.
        setInteger(MediaFormat.KEY_PRIORITY, 0)
        setInteger(MediaFormat.KEY_OPERATING_RATE, Short.MAX_VALUE.toInt())

        if (apiLevel >= Build.VERSION_CODES.R && supportsLowLatency) {
            setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
        }

        if (hdr10) {
            setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT2020)
            setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_ST2084)
            setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED)
        }
    }
}

/**
 * True zero-copy [VideoDecoder] feeding WebRTC [EncodedImage] access units straight into a
 * hardware `MediaCodec` configured directly on `SurfaceView.holder.surface`.
 *
 * Output frames are presented directly via `MediaCodec.releaseOutputBuffer(index, renderTimeNs)`
 * to `SurfaceFlinger` without passing through `SurfaceTextureHelper` or 8-bit `EglRenderer` shaders.
 */
class ZeroCopySurfaceVideoDecoder(
    private val descriptor: HardwareDecoderDescriptor,
    private val hdr10Expected: Boolean,
    private val surfaceProvider: HardwareVideoSurfaceProvider,
    private val onTelemetry: ((HardwareDecoderTelemetry) -> Unit)? = null,
) : VideoDecoder, HardwareVideoSurfaceProvider.Listener {

    companion object {
        private const val INPUT_DEQUEUE_TIMEOUT_US: Long = 10_000L
        private const val OUTPUT_DEQUEUE_TIMEOUT_US: Long = 10_000L
        private const val DRAIN_JOIN_TIMEOUT_MS: Long = 1_500L
        private const val MAX_PENDING_TIMESTAMPS: Int = 64
        private const val TELEMETRY_EMIT_STRIDE: Long = 15L
    }

    private data class FrameTimestamp(val ptsUs: Long, val enqueueNs: Long)

    private val codecLock = Any()
    private val running = AtomicBoolean(false)
    private val awaitingKeyframe = AtomicBoolean(true)

    @Volatile
    private var codec: MediaCodec? = null

    @Volatile
    private var drainThread: Thread? = null

    @Volatile
    private var configuredWidth: Int = 1920

    @Volatile
    private var configuredHeight: Int = 1080

    @Volatile
    private var lowLatencyActive: Boolean = false

    private val pendingTimestamps = ArrayDeque<FrameTimestamp>(MAX_PENDING_TIMESTAMPS)
    private var framesDecodedCount: Long = 0L
    private var framesDroppedCount: Long = 0L
    private var smoothedDecodeMs: Double = 0.0

    override fun getImplementationName(): String =
        "ZeroCopySurface(${descriptor.codecName}${if (hdr10Expected) ",HDR10" else ""})"

    override fun initDecode(
        settings: VideoDecoder.Settings?,
        callback: VideoDecoder.Callback?,
    ): VideoCodecStatus = try {
        synchronized(codecLock) {
            configuredWidth = settings?.width?.takeIf { it > 0 } ?: 1920
            configuredHeight = settings?.height?.takeIf { it > 0 } ?: 1080
            awaitingKeyframe.set(true)
            surfaceProvider.addListener(this)

            val surface = surfaceProvider.currentSurface()
            if (surface != null) {
                val ok = configureAndStartLocked(surface, configuredWidth, configuredHeight)
                if (!ok) return VideoCodecStatus.ERROR
            }
            VideoCodecStatus.OK
        }
    } catch (_: Throwable) {
        VideoCodecStatus.ERROR
    }

    override fun decode(
        frame: EncodedImage?,
        info: VideoDecoder.DecodeInfo?,
    ): VideoCodecStatus = try {
        // WebRTC M150+ passes null for DecodeInfo over JNI; keep parameters nullable and
        // never let an exception escape back into native CHECK_EXCEPTION(jni).
        val encoded = frame ?: return VideoCodecStatus.OK
        val encodedBuffer = encoded.buffer ?: return VideoCodecStatus.OK
        val isKeyframe = encoded.frameType == EncodedImage.FrameType.VideoFrameKey
        val frameWidth = encoded.encodedWidth.takeIf { it > 0 } ?: configuredWidth
        val frameHeight = encoded.encodedHeight.takeIf { it > 0 } ?: configuredHeight

        synchronized(codecLock) {
            val activeSurface = surfaceProvider.currentSurface() ?: run {
                awaitingKeyframe.set(true)
                return VideoCodecStatus.OK
            }

            if (codec == null) {
                if (!isKeyframe) return VideoCodecStatus.REQUEST_SLI
                if (!configureAndStartLocked(activeSurface, frameWidth, frameHeight)) {
                    return VideoCodecStatus.ERROR
                }
            } else if (isKeyframe && (frameWidth != configuredWidth || frameHeight != configuredHeight)) {
                // Clean codec reconfiguration on dynamic resolution switch.
                stopAndReleaseCodecLocked()
                if (!configureAndStartLocked(activeSurface, frameWidth, frameHeight)) {
                    return VideoCodecStatus.ERROR
                }
            }

            if (awaitingKeyframe.get()) {
                if (!isKeyframe) {
                    return VideoCodecStatus.REQUEST_SLI
                }
                awaitingKeyframe.set(false)
            }

            val activeCodec = codec ?: return VideoCodecStatus.REQUEST_SLI
            val size = encodedBuffer.remaining()
            if (size <= 0) return VideoCodecStatus.OK

            try {
                val inputIndex = activeCodec.dequeueInputBuffer(INPUT_DEQUEUE_TIMEOUT_US)
                if (inputIndex < 0) {
                    framesDroppedCount += 1L
                    return VideoCodecStatus.NO_OUTPUT
                }
                val inputBuffer = activeCodec.getInputBuffer(inputIndex)
                    ?: return VideoCodecStatus.ERROR
                inputBuffer.clear()
                if (size > inputBuffer.remaining()) {
                    activeCodec.queueInputBuffer(inputIndex, 0, 0, 0L, 0)
                    framesDroppedCount += 1L
                    return VideoCodecStatus.NO_OUTPUT
                }
                val dup = encodedBuffer.slice()
                inputBuffer.put(dup)

                val ptsUs = encoded.captureTimeNs / 1_000L
                val nowNs = System.nanoTime()
                synchronized(pendingTimestamps) {
                    if (pendingTimestamps.size >= MAX_PENDING_TIMESTAMPS) {
                        pendingTimestamps.removeFirst()
                    }
                    pendingTimestamps.addLast(FrameTimestamp(ptsUs, nowNs))
                }

                val flags = if (isKeyframe) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
                activeCodec.queueInputBuffer(inputIndex, 0, size, ptsUs, flags)
                VideoCodecStatus.OK
            } catch (_: IllegalStateException) {
                awaitingKeyframe.set(true)
                stopAndReleaseCodecLocked()
                VideoCodecStatus.REQUEST_SLI
            } catch (_: Throwable) {
                awaitingKeyframe.set(true)
                stopAndReleaseCodecLocked()
                VideoCodecStatus.ERROR
            }
        }
    } catch (_: Throwable) {
        VideoCodecStatus.ERROR
    }

    override fun release(): VideoCodecStatus {
        runCatching { surfaceProvider.removeListener(this) }
        synchronized(codecLock) {
            stopAndReleaseCodecLocked()
        }
        return VideoCodecStatus.OK
    }

    override fun onSurfaceAvailable(surface: Surface, width: Int, height: Int) {
        synchronized(codecLock) {
            val existing = codec
            if (existing != null && running.get()) {
                // Seamless output surface swap without tearing down the stream.
                val swapped = runCatching {
                    existing.setOutputSurface(surface)
                    true
                }.getOrDefault(false)
                if (swapped) return
                stopAndReleaseCodecLocked()
            }
            awaitingKeyframe.set(true)
            configureAndStartLocked(surface, configuredWidth, configuredHeight)
        }
    }

    override fun onSurfaceDestroyed() {
        // Synchronously release MediaCodec before SurfaceFlinger destroys the BufferQueue.
        synchronized(codecLock) {
            awaitingKeyframe.set(true)
            stopAndReleaseCodecLocked()
        }
    }

    private fun configureAndStartLocked(surface: Surface, width: Int, height: Int): Boolean {
        stopAndReleaseCodecLocked()
        return try {
            val created = MediaCodec.createByCodecName(descriptor.codecName)
            val useLowLatency = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && descriptor.supportsLowLatency
            val format = ZeroCopyMediaFormatBuilder.buildFormat(
                mimeType = descriptor.mimeType,
                width = width,
                height = height,
                hdr10 = hdr10Expected,
                supportsLowLatency = useLowLatency,
            )
            created.configure(format, surface, /* crypto = */ null, /* flags = */ 0)
            created.start()

            configuredWidth = width
            configuredHeight = height
            lowLatencyActive = useLowLatency
            codec = created
            running.set(true)
            startDrainThreadLocked(created)
            emitTelemetry(lastDecodeMs = 0.0)
            true
        } catch (_: Exception) {
            stopAndReleaseCodecLocked()
            false
        }
    }

    private fun startDrainThreadLocked(activeCodec: MediaCodec) {
        val thread = Thread({
            runCatching { Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_DISPLAY) }
            val info = MediaCodec.BufferInfo()
            while (running.get() && codec === activeCodec) {
                val outIndex = try {
                    activeCodec.dequeueOutputBuffer(info, OUTPUT_DEQUEUE_TIMEOUT_US)
                } catch (_: IllegalStateException) {
                    break
                } catch (_: Exception) {
                    break
                }

                when {
                    outIndex >= 0 -> {
                        val renderNs = System.nanoTime()
                        runCatching {
                            // Direct zero-copy presentation onto SurfaceView.holder.surface
                            activeCodec.releaseOutputBuffer(outIndex, renderNs)
                        }
                        val decodeMs = recordDecodeLatencyMs(info.presentationTimeUs, renderNs)
                        framesDecodedCount += 1L
                        if (framesDecodedCount == 1L || framesDecodedCount % TELEMETRY_EMIT_STRIDE == 0L) {
                            emitTelemetry(decodeMs)
                        }
                    }

                    outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        runCatching {
                            val outFormat = activeCodec.outputFormat
                            val w = outFormat.getInteger(MediaFormat.KEY_WIDTH)
                            val h = outFormat.getInteger(MediaFormat.KEY_HEIGHT)
                            if (w > 0 && h > 0) {
                                configuredWidth = w
                                configuredHeight = h
                            }
                            emitTelemetry(smoothedDecodeMs)
                        }
                    }
                }
            }
        }, "Cynthia-ZeroCopyDrain").apply {
            isDaemon = true
            start()
        }
        drainThread = thread
    }

    private fun stopAndReleaseCodecLocked() {
        running.set(false)
        val thread = drainThread
        drainThread = null
        val active = codec
        codec = null

        if (thread != null && thread !== Thread.currentThread()) {
            runCatching { thread.join(DRAIN_JOIN_TIMEOUT_MS) }
        }
        if (active != null) {
            runCatching { active.stop() }
            runCatching { active.release() }
        }
        synchronized(pendingTimestamps) {
            pendingTimestamps.clear()
        }
    }

    private fun recordDecodeLatencyMs(ptsUs: Long, doneNs: Long): Double {
        var enqueueNs = -1L
        synchronized(pendingTimestamps) {
            while (pendingTimestamps.isNotEmpty()) {
                val head = pendingTimestamps.peekFirst() ?: break
                if (head.ptsUs == ptsUs) {
                    enqueueNs = pendingTimestamps.removeFirst().enqueueNs
                    break
                } else if (head.ptsUs < ptsUs) {
                    pendingTimestamps.removeFirst()
                } else {
                    break
                }
            }
        }
        if (enqueueNs <= 0L || doneNs < enqueueNs) return smoothedDecodeMs
        val ms = (doneNs - enqueueNs) / 1_000_000.0
        smoothedDecodeMs = if (smoothedDecodeMs == 0.0) ms else (smoothedDecodeMs * 0.8 + ms * 0.2)
        return ms
    }

    private fun emitTelemetry(lastDecodeMs: Double) {
        onTelemetry?.invoke(
            HardwareDecoderTelemetry(
                codecName = descriptor.codecName,
                mimeType = descriptor.mimeType,
                hdr10Active = hdr10Expected,
                lowLatencyEnabled = lowLatencyActive,
                outputWidth = configuredWidth,
                outputHeight = configuredHeight,
                framesDecoded = framesDecodedCount,
                framesDropped = framesDroppedCount,
                lastDecodeTimeMs = lastDecodeMs,
                avgDecodeTimeMs = smoothedDecodeMs,
            )
        )
    }
}
