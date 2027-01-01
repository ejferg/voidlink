package com.voidlink.core.network

import com.voidlink.core.api.MintTokenRequest
import com.voidlink.core.api.MintTokenResponse
import com.voidlink.core.api.VIBEPOLLO_CLIENT_SCOPES
import com.voidlink.core.model.HostProfile
import com.voidlink.core.security.PinnedHostCertificate
import com.voidlink.core.security.TofuCertificateManager
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.Credentials
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.UUID

sealed interface OnboardingResult {
    data class Paired(
        val hostProfile: HostProfile,
        val apiToken: String,
        val pinnedCertificate: PinnedHostCertificate,
    ) : OnboardingResult

    data class AuthFailed(val httpStatus: Int, val detail: String) : OnboardingResult
    data class Unreachable(val detail: String) : OnboardingResult
}

/**
 * Orchestrates the `:47991` QR/PIN -> `:47990` TOFU certificate-pinning state machine
 * AND the Bridge-free direct `:47990` token / credential fallback.
 *
 * Guarantees that a host certificate is pinned ONLY after an authenticated HTTP 200
 * handshake succeeds directly against `https://<host>:47990`.
 */
class HostOnboardingCoordinator(
    private val tofuManager: TofuCertificateManager,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val json: Json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    },
) {
    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }

    /**
     * Completes onboarding after either:
     * - Opportunistic `:47991` QR/PIN pairing (`/pair/poll` -> `Approved(token, hostName)`), OR
     * - Bridge-free direct `:47990` manual Bearer token entry.
     *
     * Performs an authenticated `PAIRING_PROBE` `GET https://<host>:<port>/api/webrtc/capabilities`,
     * and pins the leaf X.509 SHA-256 fingerprint ONLY if Vibepollo responds HTTP 200.
     */
    suspend fun completeWithBearerToken(
        host: String,
        apiToken: String,
        displayName: String = "",
        vibepolloPort: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
        bridgePort: Int = HostProfile.DEFAULT_BRIDGE_PORT,
    ): OnboardingResult = withContext(ioDispatcher) {
        val cleanHost = host.trim()
        val cleanToken = apiToken.trim()
        if (cleanToken.isEmpty()) {
            return@withContext OnboardingResult.AuthFailed(401, "Bearer API token is required.")
        }
        val probe = tofuManager.createPairingProbeClient(cleanHost, vibepolloPort)
        val req = Request.Builder()
            .url("https://$cleanHost:$vibepolloPort/api/webrtc/capabilities")
            .header("Accept", "application/json")
            .header("Authorization", "Bearer $cleanToken")
            .get()
            .build()

        try {
            probe.client.newCall(req).execute().use { resp ->
                if (resp.code == 401 || resp.code == 403) {
                    return@withContext OnboardingResult.AuthFailed(
                        httpStatus = resp.code,
                        detail = "Vibepollo rejected the Bearer token (HTTP ${resp.code}).",
                    )
                }
                if (!resp.isSuccessful) {
                    return@withContext OnboardingResult.Unreachable(
                        "Direct :$vibepolloPort probe returned HTTP ${resp.code}."
                    )
                }
            }
        } catch (err: IOException) {
            return@withContext OnboardingResult.Unreachable(
                err.message ?: "Could not reach Vibepollo directly at https://$cleanHost:$vibepolloPort."
            )
        }

        val captured = probe.capturedCertificate()
            ?: return@withContext OnboardingResult.Unreachable(
                "TLS handshake completed without presenting a leaf certificate."
            )

        val pinned = tofuManager.confirmAndPin(cleanHost, vibepolloPort, captured)
        val route = TailscaleHostClassifier.classifyRoute(cleanHost)
        val profile = HostProfile(
            id = UUID.randomUUID().toString(),
            name = displayName.trim().ifEmpty { cleanHost },
            hostAddress = cleanHost,
            vibepolloPort = vibepolloPort,
            bridgePort = bridgePort,
            pinnedCertSha256 = pinned.sha256Hex,
            profileType = when (route) {
                HostConnectionRoute.DIRECT_TAILSCALE -> com.voidlink.core.model.StreamProfileType.REMOTE_TAILSCALE_WAN
                HostConnectionRoute.DIRECT_LAN -> com.voidlink.core.model.StreamProfileType.LOCAL_GIGE
            },
        )
        OnboardingResult.Paired(
            hostProfile = profile,
            apiToken = cleanToken,
            pinnedCertificate = pinned,
        )
    }

    /**
     * Bridge-free direct `:47990` fallback using Vibepollo admin username & password:
     * 1. Probes `POST https://<host>:<port>/api/token` with HTTP Basic Auth and [VIBEPOLLO_CLIENT_SCOPES].
     * 2. Verifies the minted Bearer token against `GET /api/webrtc/capabilities` and pins the
     *    presented leaf certificate fingerprint.
     */
    suspend fun completeWithCredentials(
        host: String,
        username: String,
        password: String,
        displayName: String = "",
        vibepolloPort: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
        bridgePort: Int = HostProfile.DEFAULT_BRIDGE_PORT,
    ): OnboardingResult = withContext(ioDispatcher) {
        val cleanHost = host.trim()
        if (username.isBlank() || password.isEmpty()) {
            return@withContext OnboardingResult.AuthFailed(401, "Username and password are required.")
        }
        val probe = tofuManager.createPairingProbeClient(cleanHost, vibepolloPort)
        val mintPayload = json.encodeToString(MintTokenRequest(scopes = VIBEPOLLO_CLIENT_SCOPES))
            .toRequestBody(JSON_MEDIA_TYPE)
        val req = Request.Builder()
            .url("https://$cleanHost:$vibepolloPort/api/token")
            .header("Accept", "application/json")
            .header("Authorization", Credentials.basic(username, password, Charsets.UTF_8))
            .post(mintPayload)
            .build()

        val mintedToken: String = try {
            probe.client.newCall(req).execute().use { resp ->
                if (resp.code == 401 || resp.code == 403) {
                    return@withContext OnboardingResult.AuthFailed(
                        httpStatus = resp.code,
                        detail = "Invalid Vibepollo username or password.",
                    )
                }
                val text = resp.body?.string().orEmpty()
                if (!resp.isSuccessful || text.isBlank()) {
                    return@withContext OnboardingResult.Unreachable(
                        "Vibepollo refused token creation (HTTP ${resp.code})."
                    )
                }
                val parsed = json.decodeFromString<MintTokenResponse>(text)
                parsed.token?.trim().takeUnless { it.isNullOrEmpty() }
                    ?: return@withContext OnboardingResult.Unreachable(
                        parsed.error ?: "Vibepollo did not return a scoped API token."
                    )
            }
        } catch (err: IOException) {
            return@withContext OnboardingResult.Unreachable(
                err.message ?: "Could not reach Vibepollo at https://$cleanHost:$vibepolloPort."
            )
        }

        completeWithBearerToken(
            host = cleanHost,
            apiToken = mintedToken,
            displayName = displayName,
            vibepolloPort = vibepolloPort,
            bridgePort = bridgePort,
        )
    }
}
