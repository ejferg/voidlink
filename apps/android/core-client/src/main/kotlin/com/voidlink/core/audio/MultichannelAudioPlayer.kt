package com.voidlink.core.audio

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import org.webrtc.audio.JavaAudioDeviceModule
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Builds the receive-only [JavaAudioDeviceModule] for WebRTC with `USAGE_GAME`,
 * low-latency output, 48 kHz stereo, and hardware AEC/NS disabled so Android TV never
 * drops into telephony `VOICE_COMMUNICATION` mode.
 */
object WebRtcAudioModuleFactory {
    fun create(context: Context): JavaAudioDeviceModule =
        JavaAudioDeviceModule.builder(context.applicationContext)
            .setOutputSampleRate(AudioChannelLayout.SAMPLE_RATE_HZ)
            .setUseStereoOutput(true)
            .setUseLowLatency(true)
            .setUseHardwareAcousticEchoCanceler(false)
            .setUseHardwareNoiseSuppressor(false)
            .setAudioAttributes(GameAudioAttributesFactory.create())
            .setEnableVolumeLogger(false)
            .createAudioDeviceModule()
}

/**
 * Low-latency multichannel PCM `AudioTrack` sink (Stereo / 5.1 / 7.1 eARC) with
 * automatic Android `AudioFocus` management and HDMI/eARC device-routing recovery.
 */
class MultichannelAudioPlayer(
    context: Context,
    private val initialLayout: AudioChannelLayout = AudioChannelLayout.STEREO,
) {
    private val audioManager =
        context.applicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

    private val lock = Any()
    private val started = AtomicBoolean(false)

    @Volatile
    private var activeLayout: AudioChannelLayout = initialLayout

    @Volatile
    private var audioTrack: AudioTrack? = null

    @Volatile
    private var muted: Boolean = false

    @Volatile
    private var volumeGain: Float = 1.0f

    private var focusRequest: AudioFocusRequest? = null
    private var deviceCallback: AudioDeviceCallback? = null

    fun currentLayout(): AudioChannelLayout = activeLayout

    fun start(layout: AudioChannelLayout = activeLayout): Boolean {
        synchronized(lock) {
            activeLayout = layout
            requestAudioFocusLocked()
            registerRoutingRecoveryLocked()
            val ok = rebuildAudioTrackLocked(layout)
            started.set(ok)
            return ok
        }
    }

    /** Writes decoded interleaved 16-bit PCM frames to the active `AudioTrack` without blocking video. */
    fun writePcm16(pcmBuffer: ByteBuffer, sizeBytes: Int = pcmBuffer.remaining()): Int {
        val track = audioTrack ?: return 0
        if (!started.get() || sizeBytes <= 0) return 0
        return try {
            val written = track.write(pcmBuffer, sizeBytes, AudioTrack.WRITE_NON_BLOCKING)
            if (written == AudioTrack.ERROR_DEAD_OBJECT) {
                recoverRouting()
                0
            } else {
                written
            }
        } catch (_: IllegalStateException) {
            0
        }
    }

    fun setVolume(gain: Float) {
        val clamped = gain.coerceIn(0.0f, 1.0f)
        volumeGain = clamped
        synchronized(lock) {
            audioTrack?.setVolume(if (muted) 0.0f else clamped)
        }
    }

    fun setMuted(isMuted: Boolean) {
        muted = isMuted
        synchronized(lock) {
            audioTrack?.setVolume(if (isMuted) 0.0f else volumeGain)
        }
    }

    fun recoverRouting() {
        synchronized(lock) {
            if (!started.get()) return
            rebuildAudioTrackLocked(activeLayout)
        }
    }

    fun stop() {
        synchronized(lock) {
            started.set(false)
            releaseAudioTrackLocked()
            unregisterRoutingRecoveryLocked()
            abandonAudioFocusLocked()
        }
    }

    private fun rebuildAudioTrackLocked(layout: AudioChannelLayout): Boolean {
        releaseAudioTrackLocked()
        return try {
            val minBuf = AudioTrack.getMinBufferSize(
                AudioChannelLayout.SAMPLE_RATE_HZ,
                layout.androidChannelOutMask,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            val bufferSize = maxOf(minBuf, layout.targetBufferBytes(20))
            val format = AudioFormat.Builder()
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setSampleRate(AudioChannelLayout.SAMPLE_RATE_HZ)
                .setChannelMask(layout.androidChannelOutMask)
                .build()

            val track = AudioTrack.Builder()
                .setAudioAttributes(GameAudioAttributesFactory.create())
                .setAudioFormat(format)
                .setBufferSizeInBytes(bufferSize)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
                .build()

            track.setVolume(if (muted) 0.0f else volumeGain)
            track.play()
            audioTrack = track
            true
        } catch (_: Exception) {
            // Fall back to Stereo if the connected HDMI sink rejects 5.1/7.1 PCM.
            if (layout != AudioChannelLayout.STEREO) {
                activeLayout = AudioChannelLayout.STEREO
                rebuildAudioTrackLocked(AudioChannelLayout.STEREO)
            } else {
                releaseAudioTrackLocked()
                false
            }
        }
    }

    private fun releaseAudioTrackLocked() {
        val track = audioTrack
        audioTrack = null
        if (track != null) {
            runCatching { track.pause() }
            runCatching { track.flush() }
            runCatching { track.stop() }
            runCatching { track.release() }
        }
    }

    private fun requestAudioFocusLocked() {
        val am = audioManager ?: return
        if (focusRequest != null) return
        val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(GameAudioAttributesFactory.create())
            .setOnAudioFocusChangeListener { change ->
                when (change) {
                    AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
                    AudioManager.AUDIOFOCUS_LOSS,
                    -> setMuted(true)

                    AudioManager.AUDIOFOCUS_GAIN -> setMuted(false)
                }
            }
            .build()
        focusRequest = req
        runCatching { am.requestAudioFocus(req) }
    }

    private fun abandonAudioFocusLocked() {
        val am = audioManager ?: return
        val req = focusRequest ?: return
        focusRequest = null
        runCatching { am.abandonAudioFocusRequest(req) }
    }

    private fun registerRoutingRecoveryLocked() {
        val am = audioManager ?: return
        if (deviceCallback != null) return
        val cb = object : AudioDeviceCallback() {
            override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) {
                if (addedDevices?.any { it.isSink } == true) {
                    recoverRouting()
                }
            }

            override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) {
                if (removedDevices?.any { it.isSink } == true) {
                    recoverRouting()
                }
            }
        }
        deviceCallback = cb
        runCatching {
            am.registerAudioDeviceCallback(cb, Handler(Looper.getMainLooper()))
        }
    }

    private fun unregisterRoutingRecoveryLocked() {
        val am = audioManager ?: return
        val cb = deviceCallback ?: return
        deviceCallback = null
        runCatching { am.unregisterAudioDeviceCallback(cb) }
    }
}
