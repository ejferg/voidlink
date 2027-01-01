package com.voidlink.core.network

import com.voidlink.core.model.HostProfile
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

@Serializable
data class BridgeVibepolloHealth(
    val reachable: Boolean,
    val port: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
    val statusCode: Int? = null,
    val reason: String = "",
)

data class BridgePingInfo(
    val ip: String,
    val hostname: String,
    val bridgePort: Int,
    val vibepolloHealth: BridgeVibepolloHealth,
)

/**
 * Concurrent `/24` LAN scanner for opportunistic VoidLink Bridge (`:47991`) discovery.
 * Mirrors `packages/core/src/lan.ts` and `packages/client-ui/src/transport/lan-scanner.js`.
 */
class LanBridgeScanner internal constructor(
    private val httpClient: OkHttpClient,
    private val ioDispatcher: CoroutineDispatcher,
    private val json: Json,
    private val allowLoopbackTestPort: Boolean,
) {
    constructor(
        httpClient: OkHttpClient = defaultScannerClient(),
        ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
        json: Json = Json { ignoreUnknownKeys = true },
    ) : this(httpClient, ioDispatcher, json, allowLoopbackTestPort = false)
    companion object {
        const val DEFAULT_CONCURRENCY: Int = 10
        const val DEFAULT_TIMEOUT_MS: Long = 1200L
        const val INTER_SUBNET_BREATHER_MS: Long = 180L

        val COMMON_SUBNETS: List<String> = listOf(
            "10.0.0",
            "192.168.1",
            "192.168.0",
            "10.0.1",
            "192.168.50",
            "192.168.68",
        )

        val PRIORITY_OCTETS: List<Int> = (1..64).toList() + listOf(
            100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
            115, 120, 128, 150,
            200, 201, 202, 210, 250, 254,
        )

        fun defaultScannerClient(timeoutMs: Long = DEFAULT_TIMEOUT_MS): OkHttpClient =
            OkHttpClient.Builder()
                .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .writeTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .retryOnConnectionFailure(false)
                .build()

        fun extractRfc1918Subnet24(raw: String?): String? {
            if (raw.isNullOrBlank()) return null
            val match = Regex("\\b\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\b").findAll(raw)
            for (m in match) {
                val ip = m.value
                if (NetworkBoundaryPolicy.isRfc1918PrivateIpv4(ip)) {
                    val lastDot = ip.lastIndexOf('.')
                    if (lastDot > 0) return ip.substring(0, lastDot)
                }
            }
            return null
        }

        fun buildCandidateSubnets(hints: List<String?>): List<String> {
            val out = LinkedHashSet<String>()
            for (hint in hints) {
                val trimmed = hint?.trim().orEmpty()
                if (trimmed.isEmpty()) continue
                if (Regex("^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$").matches(trimmed) &&
                    NetworkBoundaryPolicy.isRfc1918PrivateIpv4("$trimmed.1")
                ) {
                    out.add(trimmed)
                } else {
                    extractRfc1918Subnet24(trimmed)?.let { out.add(it) }
                }
            }
            out.addAll(COMMON_SUBNETS)
            return out.toList()
        }

        fun buildInterleavedPriorityIps(subnets: List<String>): List<String> {
            val ips = ArrayList<String>(subnets.size * PRIORITY_OCTETS.size)
            for (octet in PRIORITY_OCTETS) {
                for (subnet in subnets) {
                    ips.add("$subnet.$octet")
                }
            }
            return ips
        }

        internal fun parseBridgePingResponse(
            host: String,
            fallbackPort: Int,
            bodyText: String,
            json: Json = Json { ignoreUnknownKeys = true },
        ): BridgePingInfo? {
            val root = runCatching { json.parseToJsonElement(bodyText) as? JsonObject }.getOrNull()
                ?: return null
            val bridgeOk = (root["bridge"] as? JsonPrimitive)?.content == "ok"
            val vibepolloElem: JsonElement? = root["vibepollo"]
            val hasVibepolloField = vibepolloElem != null

            if (!bridgeOk && !hasVibepolloField) return null

            val health = when (vibepolloElem) {
                is JsonPrimitive -> {
                    val ok = vibepolloElem.booleanOrNull == true
                    if (!bridgeOk && !ok) return null
                    BridgeVibepolloHealth(reachable = ok, port = HostProfile.DEFAULT_VIBEPOLLO_PORT)
                }

                is JsonObject -> {
                    BridgeVibepolloHealth(
                        reachable = vibepolloElem["reachable"]?.jsonPrimitive?.booleanOrNull == true,
                        port = vibepolloElem["port"]?.jsonPrimitive?.intOrNull
                            ?: HostProfile.DEFAULT_VIBEPOLLO_PORT,
                        statusCode = vibepolloElem["statusCode"]?.jsonPrimitive?.intOrNull,
                        reason = vibepolloElem["reason"]?.jsonPrimitive?.content.orEmpty(),
                    )
                }

                else -> {
                    if (!bridgeOk) return null
                    BridgeVibepolloHealth(reachable = true, port = HostProfile.DEFAULT_VIBEPOLLO_PORT)
                }
            }

            val hostLabel = (root["hostname"] as? JsonPrimitive)?.content?.trim()
                ?.takeIf { it.isNotEmpty() } ?: "Vibepollo PC"
            val port = (root["port"] as? JsonPrimitive)?.intOrNull ?: fallbackPort
            return BridgePingInfo(
                ip = host,
                hostname = hostLabel,
                bridgePort = port,
                vibepolloHealth = health,
            )
        }
    }

    /**
     * Probes a single host's `:47991/vibepollo-bridge/ping` endpoint after verifying it complies
     * with [NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl].
     */
    suspend fun probeBridge(
        host: String,
        port: Int = HostProfile.DEFAULT_BRIDGE_PORT,
    ): BridgePingInfo? = withContext(ioDispatcher) {
        val cleanHost = host.trim()
        val url = "http://$cleanHost:$port${NetworkBoundaryPolicy.BRIDGE_PING_PATH}"
        val allowed = NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(url) ||
            (allowLoopbackTestPort && NetworkBoundaryPolicy.isLoopbackIpv4(cleanHost))
        if (!allowed) {
            return@withContext null
        }
        val req = Request.Builder().url(url).get().build()
        try {
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext null
                val body = resp.body?.string().orEmpty()
                parseBridgePingResponse(host.trim(), port, body, json)
            }
        } catch (ce: CancellationException) {
            throw ce
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Runs a two-phase LAN sweep:
     * 1. Interleaved priority-octet pass across the verified local subnet (or all candidate subnets).
     * 2. Remaining `/24` host octets with a breather delay between subnets.
     */
    suspend fun scanLan(
        verifiedLocalIp: String? = TailscaleHostClassifier.inspectLocalInterfaces().second,
        savedHostHints: List<String> = emptyList(),
        port: Int = HostProfile.DEFAULT_BRIDGE_PORT,
        concurrency: Int = DEFAULT_CONCURRENCY,
        breatherMs: Long = INTER_SUBNET_BREATHER_MS,
        onProgress: ((String) -> Unit)? = null,
    ): BridgePingInfo? {
        val verifiedSubnet = extractRfc1918Subnet24(verifiedLocalIp)
        val subnets = buildCandidateSubnets(listOf(verifiedSubnet) + savedHostHints)
        val prioritySubnets = if (verifiedSubnet != null) listOf(subnets.first()) else subnets
        val fastIps = buildInterleavedPriorityIps(prioritySubnets)
        val probed = HashSet<String>(fastIps)

        onProgress?.invoke(
            if (verifiedSubnet != null) {
                "Quick-scanning $verifiedSubnet.x…"
            } else {
                "Quick-scanning LAN subnets…"
            }
        )
        val quickHit = probeBounded(fastIps, port, concurrency) { done, total ->
            onProgress?.invoke("Quick-scanning LAN ($done/$total)…")
        }
        if (quickHit != null) return quickHit

        for (prefix in subnets) {
            if (breatherMs > 0) delay(breatherMs)
            val remaining = (1..254).map { "$prefix.$it" }.filter { it !in probed }
            if (remaining.isEmpty()) continue
            onProgress?.invoke("Scanning $prefix.x (0/${remaining.size})…")
            val hit = probeBounded(remaining, port, concurrency) { done, total ->
                onProgress?.invoke("Scanning $prefix.x ($done/$total)…")
            }
            if (hit != null) return hit
        }
        return null
    }

    private suspend fun probeBounded(
        ips: List<String>,
        port: Int,
        concurrency: Int,
        onStep: (Int, Int) -> Unit,
    ): BridgePingInfo? = coroutineScope {
        val semaphore = Semaphore(concurrency.coerceIn(4, 24))
        val found = AtomicReference<BridgePingInfo?>(null)
        val scanned = AtomicInteger(0)

        val jobs = ips.map { ip ->
            async(ioDispatcher) {
                if (found.get() != null) return@async
                semaphore.withPermit {
                    if (found.get() != null) return@withPermit
                    val hit = probeBridge(ip, port)
                    if (hit != null) {
                        found.compareAndSet(null, hit)
                    }
                    val count = scanned.incrementAndGet()
                    if (count % 10 == 0 || count == ips.size) {
                        onStep(count, ips.size)
                    }
                }
            }
        }
        jobs.awaitAll()
        found.get()
    }
}
