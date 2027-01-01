package com.voidlink.core.security

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** Canonical host+port pin key (e.g. `10.0.0.40:47990` or `gaming-pc.tail1234.ts.net:47990`). */
object HostPinKey {
    fun forEndpoint(host: String, port: Int): String {
        val cleanHost = host.trim().lowercase().trimEnd('.')
        require(cleanHost.isNotEmpty()) { "Host cannot be blank" }
        require(port in 1..65535) { "Invalid port: $port" }
        return "$cleanHost:$port"
    }
}

@Serializable
data class PinnedHostCertificate(
    val hostKey: String,
    val sha256Hex: String,
    val subjectDn: String = "",
    val notAfterEpochMs: Long = 0L,
    val pinnedAtEpochMs: Long = 0L,
)

/**
 * Persistence contract for per-host `:47990` TOFU certificate fingerprints.
 */
interface CertPinStore {
    fun getPin(hostKey: String): PinnedHostCertificate?
    fun savePin(pin: PinnedHostCertificate)
    fun removePin(hostKey: String)
    fun listPins(): Map<String, PinnedHostCertificate>
}

/**
 * Thread-safe in-memory [CertPinStore] for unit tests and ephemeral contexts.
 */
class InMemoryCertPinStore : CertPinStore {
    private val pins = ConcurrentHashMap<String, PinnedHostCertificate>()

    override fun getPin(hostKey: String): PinnedHostCertificate? = pins[hostKey]

    override fun savePin(pin: PinnedHostCertificate) {
        val normalized = CertFingerprint.normalizeSha256(pin.sha256Hex)
            ?: throw IllegalArgumentException("Invalid SHA-256 fingerprint for ${pin.hostKey}")
        pins[pin.hostKey] = pin.copy(sha256Hex = normalized)
    }

    override fun removePin(hostKey: String) {
        pins.remove(hostKey)
    }

    override fun listPins(): Map<String, PinnedHostCertificate> = pins.toMap()
}

/**
 * Atomic JSON file-backed [CertPinStore] (writes via sibling temp file + atomic rename)
 * with zero Android UI/SharedPreferences coupling. Safe for `context.filesDir` and JVM tests.
 */
class JsonFileCertPinStore(
    private val storageFile: File,
    private val json: Json = Json {
        prettyPrint = true
        ignoreUnknownKeys = true
    },
) : CertPinStore {

    @Serializable
    private data class StoreEnvelope(
        val version: Int = 1,
        val pins: Map<String, PinnedHostCertificate> = emptyMap(),
    )

    private val lock = Any()
    private val cache = LinkedHashMap<String, PinnedHostCertificate>()

    init {
        loadFromDisk()
    }

    override fun getPin(hostKey: String): PinnedHostCertificate? = synchronized(lock) {
        cache[hostKey]
    }

    override fun savePin(pin: PinnedHostCertificate) {
        val normalized = CertFingerprint.normalizeSha256(pin.sha256Hex)
            ?: throw IllegalArgumentException("Invalid SHA-256 fingerprint for ${pin.hostKey}")
        synchronized(lock) {
            cache[pin.hostKey] = pin.copy(sha256Hex = normalized)
            persistToDiskLocked()
        }
    }

    override fun removePin(hostKey: String) {
        synchronized(lock) {
            if (cache.remove(hostKey) != null) {
                persistToDiskLocked()
            }
        }
    }

    override fun listPins(): Map<String, PinnedHostCertificate> = synchronized(lock) {
        cache.toMap()
    }

    private fun loadFromDisk() {
        synchronized(lock) {
            cache.clear()
            if (!storageFile.exists() || !storageFile.isFile) return
            val raw = runCatching { storageFile.readText(Charsets.UTF_8) }.getOrNull().orEmpty()
            if (raw.isBlank()) return
            val envelope = runCatching { json.decodeFromString<StoreEnvelope>(raw) }.getOrNull() ?: return
            for ((key, entry) in envelope.pins) {
                val normalized = CertFingerprint.normalizeSha256(entry.sha256Hex) ?: continue
                cache[key] = entry.copy(hostKey = key, sha256Hex = normalized)
            }
        }
    }

    private fun persistToDiskLocked() {
        storageFile.parentFile?.mkdirs()
        val payload = json.encodeToString(StoreEnvelope(version = 1, pins = cache.toMap()))
        val tmpFile = File(storageFile.parentFile, "${storageFile.name}.tmp")
        tmpFile.writeText(payload, Charsets.UTF_8)
        if (!tmpFile.renameTo(storageFile)) {
            storageFile.writeText(payload, Charsets.UTF_8)
            tmpFile.delete()
        }
    }
}
