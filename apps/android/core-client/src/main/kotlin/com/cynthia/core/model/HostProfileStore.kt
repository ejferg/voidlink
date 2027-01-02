package com.cynthia.core.model

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

/**
 * Saved Vibepollo host profile paired with its scoped Bearer API token.
 * Never log [apiToken] to logcat, stdout, or crash reports.
 */
@Serializable
data class SavedHostRecord(
    val profile: HostProfile,
    val apiToken: String,
)

interface HostProfileStore {
    fun listHosts(): List<SavedHostRecord>
    fun getHost(id: String): SavedHostRecord?
    fun upsertHost(record: SavedHostRecord)
    fun removeHost(id: String)
}

class InMemoryHostProfileStore : HostProfileStore {
    private val lock = Any()
    private val records = LinkedHashMap<String, SavedHostRecord>()

    override fun listHosts(): List<SavedHostRecord> = synchronized(lock) { records.values.toList() }

    override fun getHost(id: String): SavedHostRecord? = synchronized(lock) { records[id] }

    override fun upsertHost(record: SavedHostRecord) {
        synchronized(lock) {
            // Deduplicate by matching hostAddress + vibepolloPort if already saved
            val existingKey = records.entries.firstOrNull { (_, existing) ->
                existing.profile.id == record.profile.id ||
                    (existing.profile.hostAddress.equals(record.profile.hostAddress, ignoreCase = true) &&
                        existing.profile.vibepolloPort == record.profile.vibepolloPort)
            }?.key
            val normalized = if (existingKey != null && existingKey != record.profile.id) {
                record.copy(profile = record.profile.copy(id = existingKey))
            } else {
                record
            }
            records[normalized.profile.id] = normalized
        }
    }

    override fun removeHost(id: String) {
        synchronized(lock) { records.remove(id) }
    }
}

/**
 * Atomic JSON file-backed [HostProfileStore] stored in `context.filesDir` (app-private internal storage).
 * Strictly UI-agnostic so `:core-client` stays decoupled from Android Views / Compose.
 */
class JsonFileHostProfileStore(
    private val storageFile: File,
    private val json: Json = Json {
        prettyPrint = true
        ignoreUnknownKeys = true
        encodeDefaults = true
    },
) : HostProfileStore {

    @Serializable
    private data class Envelope(
        val version: Int = 1,
        val hosts: List<SavedHostRecord> = emptyList(),
    )

    private val lock = Any()
    private val records = LinkedHashMap<String, SavedHostRecord>()

    init {
        loadFromDisk()
    }

    override fun listHosts(): List<SavedHostRecord> = synchronized(lock) { records.values.toList() }

    override fun getHost(id: String): SavedHostRecord? = synchronized(lock) { records[id] }

    override fun upsertHost(record: SavedHostRecord) {
        synchronized(lock) {
            val existingKey = records.entries.firstOrNull { (_, existing) ->
                existing.profile.id == record.profile.id ||
                    (existing.profile.hostAddress.equals(record.profile.hostAddress, ignoreCase = true) &&
                        existing.profile.vibepolloPort == record.profile.vibepolloPort)
            }?.key
            val normalized = if (existingKey != null && existingKey != record.profile.id) {
                record.copy(profile = record.profile.copy(id = existingKey))
            } else {
                record
            }
            records[normalized.profile.id] = normalized
            persistToDiskLocked()
        }
    }

    override fun removeHost(id: String) {
        synchronized(lock) {
            if (records.remove(id) != null) {
                persistToDiskLocked()
            }
        }
    }

    private fun loadFromDisk() {
        synchronized(lock) {
            records.clear()
            if (!storageFile.exists() || !storageFile.isFile) return
            val raw = runCatching { storageFile.readText(Charsets.UTF_8) }.getOrNull().orEmpty()
            if (raw.isBlank()) return
            val parsed = runCatching { json.decodeFromString<Envelope>(raw) }.getOrNull() ?: return
            for (item in parsed.hosts) {
                if (item.profile.id.isNotBlank() && item.profile.hostAddress.isNotBlank()) {
                    records[item.profile.id] = item
                }
            }
        }
    }

    private fun persistToDiskLocked() {
        storageFile.parentFile?.mkdirs()
        val payload = json.encodeToString(Envelope(version = 1, hosts = records.values.toList()))
        val tmp = File(storageFile.parentFile, "${storageFile.name}.tmp")
        tmp.writeText(payload, Charsets.UTF_8)
        if (!tmp.renameTo(storageFile)) {
            storageFile.writeText(payload, Charsets.UTF_8)
            tmp.delete()
        }
    }
}
