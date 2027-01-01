package com.voidlink.core.network

import com.voidlink.core.model.HostProfile
import com.voidlink.core.security.CertRotationPrompt
import com.voidlink.core.security.CertificateRotationException
import com.voidlink.core.security.TofuCertificateManager
import com.voidlink.core.security.UntrustedHostCertificateException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.IOException

/**
 * Remote Host Watchdog status distinguishing:
 * - Direct `:47990` online (zero dependency on `:47991` Bridge)
 * - Gaming PC awake & Bridge (`:47991`) online while Vibepollo (`:47990`) is down/starting
 * - Gaming PC asleep (WoL candidate) or unreachable on the network
 * - Certificate rotated (explicit re-trust required) or auth rejected
 */
sealed interface HostWatchdogStatus {
    data class OnlineDirect(
        val vibepolloPort: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
        val route: HostConnectionRoute,
    ) : HostWatchdogStatus

    data class BridgeUpVibepolloDown(
        val bridgePort: Int = HostProfile.DEFAULT_BRIDGE_PORT,
        val vibepolloPort: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
        val reason: String,
    ) : HostWatchdogStatus

    data class HostAsleepOrUnreachable(
        val wolCandidate: Boolean = true,
        val detail: String,
    ) : HostWatchdogStatus

    data class CertificateRotated(
        val prompt: CertRotationPrompt,
    ) : HostWatchdogStatus

    data class UnpinnedHost(
        val detail: String,
    ) : HostWatchdogStatus

    data class AuthFailed(
        val httpStatus: Int,
        val detail: String,
    ) : HostWatchdogStatus
}

class RemoteHostWatchdog(
    private val tofuManager: TofuCertificateManager,
    private val bridgeScanner: LanBridgeScanner = LanBridgeScanner(),
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    /**
     * Always probes direct `:47990` TOFU-pinned HTTPS first so stopping `VoidLinkBridge` (`:47991`)
     * never interrupts or flags an online Vibepollo host. Falls back to `:47991/vibepollo-bridge/ping`
     * ONLY when `:47990` is unreachable to distinguish "PC awake / Bridge online, Vibepollo down"
     * from "PC asleep / WoL candidate".
     */
    suspend fun checkHost(
        host: String,
        apiToken: String,
        vibepolloPort: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
        bridgePort: Int = HostProfile.DEFAULT_BRIDGE_PORT,
    ): HostWatchdogStatus = withContext(ioDispatcher) {
        val cleanHost = host.trim()
        val route = TailscaleHostClassifier.classifyRoute(cleanHost)
        val client = tofuManager.createPinnedClient(cleanHost, vibepolloPort)
        val req = Request.Builder()
            .url("https://$cleanHost:$vibepolloPort/api/session/status")
            .header("Accept", "application/json")
            .apply {
                if (apiToken.isNotBlank()) {
                    header("Authorization", "Bearer ${apiToken.trim()}")
                }
            }
            .get()
            .build()

        try {
            client.newCall(req).execute().use { resp ->
                if (resp.isSuccessful) {
                    return@withContext HostWatchdogStatus.OnlineDirect(
                        vibepolloPort = vibepolloPort,
                        route = route,
                    )
                }
                if (resp.code == 401 || resp.code == 403) {
                    return@withContext HostWatchdogStatus.AuthFailed(
                        httpStatus = resp.code,
                        detail = "Vibepollo rejected Bearer token (HTTP ${resp.code}).",
                    )
                }
            }
        } catch (err: IOException) {
            findCause(err, CertificateRotationException::class.java)?.let { rotated ->
                return@withContext HostWatchdogStatus.CertificateRotated(rotated.toPrompt())
            }
            findCause(err, UntrustedHostCertificateException::class.java)?.let { untrusted ->
                return@withContext HostWatchdogStatus.UnpinnedHost(untrusted.message.orEmpty())
            }
            // Direct :47990 unreachable — opportunistically probe :47991 Bridge watchdog.
        }

        val bridgePing = bridgeScanner.probeBridge(cleanHost, bridgePort)
        if (bridgePing != null) {
            val reason = bridgePing.vibepolloHealth.reason.ifBlank {
                "Gaming PC is awake (VoidLink Bridge online), waiting for Vibepollo (:${bridgePing.vibepolloHealth.port}) service…"
            }
            return@withContext HostWatchdogStatus.BridgeUpVibepolloDown(
                bridgePort = bridgePing.bridgePort,
                vibepolloPort = bridgePing.vibepolloHealth.port,
                reason = reason,
            )
        }

        HostWatchdogStatus.HostAsleepOrUnreachable(
            wolCandidate = true,
            detail = "Host $cleanHost is unreachable on :$vibepolloPort and :$bridgePort (PC may be asleep — Wake-on-LAN candidate).",
        )
    }

    private fun <T : Throwable> findCause(err: Throwable?, target: Class<T>): T? {
        var cur = err
        while (cur != null) {
            if (target.isInstance(cur)) return target.cast(cur)
            cur = cur.cause
        }
        return null
    }
}
