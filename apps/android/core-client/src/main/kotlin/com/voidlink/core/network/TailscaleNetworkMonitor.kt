package com.voidlink.core.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import com.voidlink.core.model.StreamProfileType
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.net.Inet4Address
import java.net.NetworkInterface

enum class HostConnectionRoute(val badgeLabel: String) {
    DIRECT_LAN("Direct :47990 LAN"),
    DIRECT_TAILSCALE("Direct :47990 Tailscale"),
}

data class NormalizedHostInput(
    val hostAddress: String,
    val vibepolloPort: Int,
    val bridgePort: Int,
    val route: HostConnectionRoute,
    val suggestedProfile: StreamProfileType,
)

data class VpnTransportState(
    val vpnActive: Boolean = false,
    val tailscaleIpv4: String? = null,
    val localLanIpv4: String? = null,
) {
    val badgeLabel: String
        get() = when {
            vpnActive && tailscaleIpv4 != null -> "Tailscale VPN ($tailscaleIpv4)"
            vpnActive -> "VPN Active"
            else -> "Local LAN"
        }
}

object TailscaleHostClassifier {
    /**
     * Classifies a host address as Tailscale WAN vs Local LAN.
     * Treats `100.64.0.0/10` CGNAT IPs and `*.ts.net` MagicDNS hostnames as Tailscale WAN.
     */
    fun classifyRoute(host: String): HostConnectionRoute {
        val clean = host.trim().lowercase().trimEnd('.')
        return if (NetworkBoundaryPolicy.isTailscaleCgnatIpv4(clean) || clean.endsWith(".ts.net")) {
            HostConnectionRoute.DIRECT_TAILSCALE
        } else {
            HostConnectionRoute.DIRECT_LAN
        }
    }

    /**
     * Normalizes manual host onboarding input (raw IPv4 `100.x.y.z` / `10.0.0.40`,
     * MagicDNS hostname `gaming-pc.tail1234.ts.net`, or full URL `https://...:47990` /
     * `http://...:47991`) into a canonical host + direct `:47990` / opportunistic `:47991`
     * endpoint pair. Returns `null` if the host violates [NetworkBoundaryPolicy].
     */
    fun normalizeManualInput(
        rawInput: String,
        defaultVibepolloPort: Int = 47990,
        defaultBridgePort: Int = 47991,
    ): NormalizedHostInput? {
        var text = rawInput.trim()
        if (text.isEmpty()) return null

        // Strip optional scheme & path
        if (text.contains("://")) {
            text = text.substringAfter("://")
        }
        text = text.substringBefore("/").substringBefore("?").trim()
        if (text.isEmpty()) return null

        // Extract optional explicit port
        val colonIdx = text.lastIndexOf(':')
        val hostPart: String
        var parsedPort: Int? = null
        if (colonIdx > 0 && !text.contains(']')) {
            val portCandidate = text.substring(colonIdx + 1).toIntOrNull()
            if (portCandidate != null && portCandidate in 1..65535) {
                hostPart = text.substring(0, colonIdx).trim()
                parsedPort = portCandidate
            } else {
                return null
            }
        } else {
            hostPart = text
        }

        if (!NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost(hostPart)) {
            return null
        }

        val vibepolloPort = when {
            parsedPort == null -> defaultVibepolloPort
            parsedPort == defaultBridgePort -> defaultVibepolloPort
            else -> parsedPort
        }
        val route = classifyRoute(hostPart)
        val profile = when (route) {
            HostConnectionRoute.DIRECT_TAILSCALE -> StreamProfileType.REMOTE_TAILSCALE_WAN
            HostConnectionRoute.DIRECT_LAN -> StreamProfileType.LOCAL_GIGE
        }
        return NormalizedHostInput(
            hostAddress = hostPart.trimEnd('.'),
            vibepolloPort = vibepolloPort,
            bridgePort = defaultBridgePort,
            route = route,
            suggestedProfile = profile,
        )
    }

    /**
     * Enumerates local non-loopback IPv4 addresses to detect active Tailscale `100.64.0.0/10`
     * and RFC1918 LAN addresses on Android & JVM.
     */
    fun inspectLocalInterfaces(): Pair<String?, String?> {
        var tailscaleIp: String? = null
        var lanIp: String? = null
        runCatching {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return@runCatching
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address) {
                        val ip = addr.hostAddress ?: continue
                        if (tailscaleIp == null && NetworkBoundaryPolicy.isTailscaleCgnatIpv4(ip)) {
                            tailscaleIp = ip
                        } else if (lanIp == null && NetworkBoundaryPolicy.isRfc1918PrivateIpv4(ip)) {
                            lanIp = ip
                        }
                    }
                }
            }
        }
        return tailscaleIp to lanIp
    }
}

/**
 * Monitors Android [ConnectivityManager] `TRANSPORT_VPN` and Tailscale `100.64.0.0/10`
 * interface state for Hub/HUD badges and default profile selection.
 */
class TailscaleNetworkMonitor(context: Context) {
    private val connectivityManager =
        context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

    private val _state = MutableStateFlow(snapshotCurrentState())
    val state: StateFlow<VpnTransportState> = _state.asStateFlow()

    private var callback: ConnectivityManager.NetworkCallback? = null

    fun snapshotCurrentState(): VpnTransportState {
        val cm = connectivityManager
        var vpnActive = false
        if (cm != null) {
            runCatching {
                @Suppress("DEPRECATION")
                for (network in cm.allNetworks) {
                    val caps = cm.getNetworkCapabilities(network) ?: continue
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) {
                        vpnActive = true
                        break
                    }
                }
                if (!vpnActive) {
                    val activeCaps = cm.getNetworkCapabilities(cm.activeNetwork)
                    vpnActive = activeCaps?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
                }
            }
        }
        val (tailscaleIp, lanIp) = TailscaleHostClassifier.inspectLocalInterfaces()
        return VpnTransportState(
            vpnActive = vpnActive || tailscaleIp != null,
            tailscaleIpv4 = tailscaleIp,
            localLanIpv4 = lanIp,
        )
    }

    fun start() {
        val cm = connectivityManager ?: return
        if (callback != null) return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                _state.value = snapshotCurrentState()
            }

            override fun onLost(network: Network) {
                _state.value = snapshotCurrentState()
            }

            override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                _state.value = snapshotCurrentState()
            }
        }
        callback = cb
        runCatching {
            val request = NetworkRequest.Builder()
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            cm.registerNetworkCallback(request, cb)
        }
        _state.value = snapshotCurrentState()
    }

    fun stop() {
        val cm = connectivityManager ?: return
        val cb = callback ?: return
        callback = null
        runCatching { cm.unregisterNetworkCallback(cb) }
    }
}
