package com.voidlink.core.webrtc

import com.voidlink.core.model.StreamConfig
import com.voidlink.core.model.StreamProfilePreset
import com.voidlink.core.model.StreamProfileType
import com.voidlink.core.model.VideoCodec
import com.voidlink.core.model.VideoPacingMode
import com.voidlink.core.network.HostConnectionRoute
import com.voidlink.core.network.TailscaleHostClassifier
import com.voidlink.core.network.VpnTransportState
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Per-host user-configurable streaming preferences persisted independently for Local GigE
 * vs. Remote Tailscale WAN hosts (zero hardcoded host IPs or tailnet names).
 */
@Serializable
data class HostStreamPreferences(
    val hostId: String,
    val profileType: StreamProfileType = StreamProfileType.LOCAL_GIGE,
    val autoSelectProfile: Boolean = true,
    val width: Int = 3840,
    val height: Int = 2160,
    val fps: Int = 60,
    val codec: VideoCodec = VideoCodec.HEVC,
    val hdr: Boolean = true,
    val customBitrateKbps: Int? = null,
    val customPacingMode: VideoPacingMode? = null,
    val customMtuBytes: Int? = null,
    val balancedQueueLimitMs: Int = 30,
    val audioChannels: Int = 6,
    val playAudioOnPc: Boolean = false,
)

data class ResolvedStreamProfile(
    val profileType: StreamProfileType,
    val preset: StreamProfilePreset,
    val streamConfig: StreamConfig,
    val videoMaxFrameAgeMs: Int,
    /** Safe RTP payload ceiling derived from MTU (e.g. 1180 B for 1280-byte WireGuard MTU). */
    val rtpPayloadCeilingBytes: Int,
)

object StreamProfileResolver {
    const val WIREGUARD_SAFE_MTU_BYTES: Int = 1280
    const val LOCAL_GIGE_MTU_BYTES: Int = 1500
    private const val TRANSPORT_OVERHEAD_BYTES: Int = 100

    /**
     * Automatically picks [StreamProfileType.REMOTE_TAILSCALE_WAN] when targeting a
     * `100.64.0.0/10` or `*.ts.net` host (or non-LAN host over active VPN), and
     * [StreamProfileType.LOCAL_GIGE] for local RFC1918 Gigabit LAN hosts.
     */
    fun detectDefaultProfileType(
        hostAddress: String,
        vpnState: VpnTransportState = VpnTransportState(),
    ): StreamProfileType {
        val route = TailscaleHostClassifier.classifyRoute(hostAddress)
        if (route == HostConnectionRoute.DIRECT_TAILSCALE) {
            return StreamProfileType.REMOTE_TAILSCALE_WAN
        }
        return if (vpnState.vpnActive && route != HostConnectionRoute.DIRECT_LAN) {
            StreamProfileType.REMOTE_TAILSCALE_WAN
        } else {
            StreamProfileType.LOCAL_GIGE
        }
    }

    /**
     * Resolves an effective [StreamConfig], clamped bitrate, pacing mode, `video_max_frame_age_ms`,
     * and WireGuard-safe RTP payload ceiling from per-host preferences + host capabilities.
     */
    fun resolve(
        hostAddress: String,
        prefs: HostStreamPreferences,
        hostMaxBitrateKbps: Int = 150_000,
        vpnState: VpnTransportState = VpnTransportState(),
    ): ResolvedStreamProfile {
        val activeType = if (prefs.autoSelectProfile) {
            detectDefaultProfileType(hostAddress, vpnState)
        } else {
            prefs.profileType
        }
        val preset = StreamProfilePreset.forType(activeType)

        val upperCap = minOf(preset.maxBitrateKbps, hostMaxBitrateKbps.coerceAtLeast(10_000))
        val lowerCap = minOf(preset.minBitrateKbps, upperCap)
        val rawBitrate = prefs.customBitrateKbps ?: preset.defaultBitrateKbps
        val effectiveBitrate = rawBitrate.coerceIn(lowerCap, upperCap)

        val effectivePacing = prefs.customPacingMode ?: preset.pacingMode
        val effectiveMtu = (prefs.customMtuBytes ?: preset.mtuBytes)
            .coerceIn(WIREGUARD_SAFE_MTU_BYTES, LOCAL_GIGE_MTU_BYTES)
        val frameAgeMs = when (effectivePacing) {
            VideoPacingMode.BALANCED -> prefs.balancedQueueLimitMs.coerceIn(10, 100)
            else -> (1000 / prefs.fps.coerceAtLeast(30)).coerceIn(5, 33)
        }

        val config = StreamConfig(
            width = prefs.width,
            height = prefs.height,
            fps = prefs.fps,
            codec = prefs.codec,
            hdr = prefs.hdr,
            bitrateKbps = effectiveBitrate,
            pacingMode = effectivePacing,
            mtuBytes = effectiveMtu,
            audioChannels = if (prefs.audioChannels == 6 || prefs.audioChannels == 8) prefs.audioChannels else 2,
            playAudioOnPc = prefs.playAudioOnPc,
        )

        return ResolvedStreamProfile(
            profileType = activeType,
            preset = preset,
            streamConfig = config,
            videoMaxFrameAgeMs = frameAgeMs,
            rtpPayloadCeilingBytes = (effectiveMtu - TRANSPORT_OVERHEAD_BYTES).coerceAtLeast(1100),
        )
    }
}

interface HostStreamPreferencesStore {
    fun get(hostId: String): HostStreamPreferences?
    fun save(prefs: HostStreamPreferences)
    fun remove(hostId: String)
}

class InMemoryHostStreamPreferencesStore : HostStreamPreferencesStore {
    private val map = ConcurrentHashMap<String, HostStreamPreferences>()
    override fun get(hostId: String): HostStreamPreferences? = map[hostId]
    override fun save(prefs: HostStreamPreferences) {
        map[prefs.hostId] = prefs
    }
    override fun remove(hostId: String) {
        map.remove(hostId)
    }
}

class JsonFileHostStreamPreferencesStore(
    private val storageFile: File,
    private val json: Json = Json {
        prettyPrint = true
        ignoreUnknownKeys = true
        encodeDefaults = true
    },
) : HostStreamPreferencesStore {

    @Serializable
    private data class Envelope(
        val version: Int = 1,
        val hosts: Map<String, HostStreamPreferences> = emptyMap(),
    )

    private val lock = Any()
    private val cache = LinkedHashMap<String, HostStreamPreferences>()

    init {
        load()
    }

    override fun get(hostId: String): HostStreamPreferences? = synchronized(lock) { cache[hostId] }

    override fun save(prefs: HostStreamPreferences) {
        synchronized(lock) {
            cache[prefs.hostId] = prefs
            persistLocked()
        }
    }

    override fun remove(hostId: String) {
        synchronized(lock) {
            if (cache.remove(hostId) != null) {
                persistLocked()
            }
        }
    }

    private fun load() {
        synchronized(lock) {
            cache.clear()
            if (!storageFile.exists() || !storageFile.isFile) return
            val raw = runCatching { storageFile.readText(Charsets.UTF_8) }.getOrNull().orEmpty()
            if (raw.isBlank()) return
            val parsed = runCatching { json.decodeFromString<Envelope>(raw) }.getOrNull() ?: return
            cache.putAll(parsed.hosts)
        }
    }

    private fun persistLocked() {
        storageFile.parentFile?.mkdirs()
        val payload = json.encodeToString(Envelope(version = 1, hosts = cache.toMap()))
        val tmp = File(storageFile.parentFile, "${storageFile.name}.tmp")
        tmp.writeText(payload, Charsets.UTF_8)
        if (!tmp.renameTo(storageFile)) {
            storageFile.writeText(payload, Charsets.UTF_8)
            tmp.delete()
        }
    }
}
