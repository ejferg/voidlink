package com.voidlink.core.network

import com.voidlink.core.model.HostProfile
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

@Serializable
data class PairStartRequest(
    val deviceName: String = "VoidLink Android TV",
    val clientPlatform: String = "android-tv",
)

@Serializable
data class PairStartResponse(
    val deviceCode: String,
    val pin: String,
    val expiresIn: Int = 300,
    val pollIntervalMs: Long = 2000L,
    val hostName: String = "Vibepollo PC",
    val verificationUrl: String = "",
    val verificationUrlComplete: String = "",
    val hasSavedHostToken: Boolean = false,
)

@Serializable
private data class PairPollRequest(
    val deviceCode: String,
)

@Serializable
private data class RawPairPollResponse(
    val status: String = "expired",
    val expiresIn: Int? = null,
    val token: String? = null,
    val hostName: String? = null,
)

sealed interface PairStartResult {
    data class Started(val session: PairStartResponse) : PairStartResult
    data class Unsupported(val httpStatus: Int) : PairStartResult
    data class Forbidden(val detail: String) : PairStartResult
    data class Error(val detail: String) : PairStartResult
}

sealed interface PairPollResult {
    data class Pending(val expiresIn: Int) : PairPollResult
    data class Approved(val token: String, val hostName: String) : PairPollResult
    data object Expired : PairPollResult
    data object Locked : PairPollResult
    data class Unsupported(val httpStatus: Int) : PairPollResult
    data class TransientError(val detail: String) : PairPollResult
}

/**
 * Opportunistic RFC 8628 QR/4-digit PIN pairing client for VoidLink Bridge (`:47991`).
 *
 * Strictly enforces [NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl] so cleartext HTTP is
 * never used outside `:47991` `/vibepollo-bridge/pair/` routes on local LAN / Tailscale hosts.
 */
class BridgePairingClient internal constructor(
    private val httpClient: OkHttpClient,
    private val ioDispatcher: CoroutineDispatcher,
    private val json: Json,
    private val allowLoopbackTestPort: Boolean,
) {
    constructor(
        httpClient: OkHttpClient = defaultPairingClient(),
        ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
        json: Json = Json {
            ignoreUnknownKeys = true
            encodeDefaults = true
        },
    ) : this(httpClient, ioDispatcher, json, allowLoopbackTestPort = false)
    companion object {
        const val PAIR_START_PATH: String = "/vibepollo-bridge/pair/start"
        const val PAIR_POLL_PATH: String = "/vibepollo-bridge/pair/poll"
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        fun defaultPairingClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .readTimeout(6, TimeUnit.SECONDS)
            .writeTimeout(6, TimeUnit.SECONDS)
            .build()
    }

    suspend fun startPairing(
        host: String,
        bridgePort: Int = HostProfile.DEFAULT_BRIDGE_PORT,
        deviceName: String = "VoidLink Android TV",
        clientPlatform: String = "android-tv",
    ): PairStartResult = withContext(ioDispatcher) {
        val cleanHost = host.trim()
        val url = "http://$cleanHost:$bridgePort$PAIR_START_PATH"
        val allowed = NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(url) ||
            (allowLoopbackTestPort && NetworkBoundaryPolicy.isLoopbackIpv4(cleanHost))
        if (!allowed) {
            return@withContext PairStartResult.Forbidden(
                "Cleartext pairing is only allowed against :47991 on LAN or Tailscale hosts."
            )
        }
        val body = json.encodeToString(PairStartRequest(deviceName, clientPlatform))
            .toRequestBody(JSON_MEDIA_TYPE)
        val req = Request.Builder()
            .url(url)
            .post(body)
            .header("Accept", "application/json")
            .build()

        try {
            httpClient.newCall(req).execute().use { resp ->
                if (resp.code == 404 || resp.code == 405 || resp.code == 501) {
                    return@withContext PairStartResult.Unsupported(resp.code)
                }
                if (resp.code == 403) {
                    return@withContext PairStartResult.Forbidden(
                        "Bridge rejected pairing (HTTP 403 — check LAN / Tailscale allowlist)."
                    )
                }
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful || text.isBlank()) {
                    return@withContext PairStartResult.Error("Bridge returned HTTP ${resp.code}.")
                }
                val parsed = json.decodeFromString<PairStartResponse>(text)
                if (parsed.deviceCode.isBlank() || parsed.pin.isBlank()) {
                    return@withContext PairStartResult.Error("Bridge returned an incomplete pairing response.")
                }
                PairStartResult.Started(parsed)
            }
        } catch (err: IOException) {
            PairStartResult.Error(err.message ?: "Unable to reach VoidLink Bridge on :$bridgePort.")
        } catch (err: Exception) {
            PairStartResult.Error(err.message ?: "Invalid pairing response from Bridge.")
        }
    }

    suspend fun pollPairing(
        host: String,
        deviceCode: String,
        bridgePort: Int = HostProfile.DEFAULT_BRIDGE_PORT,
    ): PairPollResult = withContext(ioDispatcher) {
        val cleanHost = host.trim()
        val url = "http://$cleanHost:$bridgePort$PAIR_POLL_PATH"
        val allowed = NetworkBoundaryPolicy.isAllowedCleartextBridgeUrl(url) ||
            (allowLoopbackTestPort && NetworkBoundaryPolicy.isLoopbackIpv4(cleanHost))
        if (!allowed) {
            return@withContext PairPollResult.TransientError("Disallowed Bridge poll URL.")
        }
        val body = json.encodeToString(PairPollRequest(deviceCode)).toRequestBody(JSON_MEDIA_TYPE)
        val req = Request.Builder()
            .url(url)
            .post(body)
            .header("Accept", "application/json")
            .build()

        try {
            httpClient.newCall(req).execute().use { resp ->
                if (resp.code == 404 || resp.code == 405 || resp.code == 501) {
                    return@withContext PairPollResult.Unsupported(resp.code)
                }
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful || text.isBlank()) {
                    return@withContext PairPollResult.TransientError("HTTP ${resp.code}")
                }
                val parsed = json.decodeFromString<RawPairPollResponse>(text)
                when (parsed.status) {
                    "approved" -> {
                        val token = parsed.token?.trim().orEmpty()
                        if (token.isEmpty()) {
                            PairPollResult.TransientError("Approved response missing token.")
                        } else {
                            PairPollResult.Approved(
                                token = token,
                                hostName = parsed.hostName?.trim().takeUnless { it.isNullOrEmpty() }
                                    ?: "Vibepollo PC",
                            )
                        }
                    }

                    "pending" -> PairPollResult.Pending(parsed.expiresIn ?: 300)
                    "locked" -> PairPollResult.Locked
                    else -> PairPollResult.Expired
                }
            }
        } catch (err: Exception) {
            PairPollResult.TransientError(err.message ?: "Bridge poll failed.")
        }
    }
}
