package com.voidlink.core.network

import com.voidlink.core.model.HostProfile
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/**
 * Enforces the strict `:47991` opportunistic cleartext Bridge vs. `:47990` direct
 * TOFU HTTPS network boundary in Kotlin.
 *
 * Android's `network_security_config.xml` `<domain>` tags do not support CIDR
 * subnets (`100.64.0.0/10` or `192.168.0.0/16`), so cleartext is permitted at the
 * XML base-config layer and strictly gated here in `:core-client`.
 */
object NetworkBoundaryPolicy {
    const val BRIDGE_PING_PATH: String = "/vibepollo-bridge/ping"
    const val BRIDGE_PAIR_PREFIX: String = "/vibepollo-bridge/pair/"

    private val IPV4_REGEX = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")
    private val SINGLE_LABEL_HOST_REGEX = Regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
    private val MAGIC_DNS_HOST_REGEX = Regex("^[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.(?:ts\\.net|local|lan|home\\.arpa)$")

    fun parseIpv4ToUInt(rawIp: String): UInt? {
        val trimmed = rawIp.trim()
        val match = IPV4_REGEX.matchEntire(trimmed) ?: return null
        val octets = IntArray(4)
        for (i in 0..3) {
            val seg = match.groupValues[i + 1]
            // Reject leading zeros to prevent octal ambiguity.
            if (seg.length > 1 && seg[0] == '0') return null
            val value = seg.toIntOrNull() ?: return null
            if (value !in 0..255) return null
            octets[i] = value
        }
        return ((octets[0].toUInt() shl 24) or
            (octets[1].toUInt() shl 16) or
            (octets[2].toUInt() shl 8) or
            octets[3].toUInt())
    }

    fun isLoopbackIpv4(rawIp: String): Boolean {
        val u32 = parseIpv4ToUInt(rawIp) ?: return false
        return (u32 and 0xFF000000u) == 0x7F000000u
    }

    fun isRfc1918PrivateIpv4(rawIp: String): Boolean {
        val u32 = parseIpv4ToUInt(rawIp) ?: return false
        return (u32 and 0xFF000000u) == 0x0A000000u ||
            (u32 and 0xFFF00000u) == 0xAC100000u ||
            (u32 and 0xFFFF0000u) == 0xC0A80000u
    }

    /** Tailscale / RFC 6598 CGNAT (`100.64.0.0/10`: `100.64.0.0` - `100.127.255.255`). */
    fun isTailscaleCgnatIpv4(rawIp: String): Boolean {
        val u32 = parseIpv4ToUInt(rawIp) ?: return false
        return (u32 and 0xFFC00000u) == 0x64400000u
    }

    fun isAllowedMagicDnsOrLocalHost(host: String): Boolean {
        val lower = host.trim().lowercase().trimEnd('.')
        if (lower.isEmpty()) return false
        if (lower == "localhost") return true
        if (IPV4_REGEX.matches(lower)) return false
        return SINGLE_LABEL_HOST_REGEX.matches(lower) || MAGIC_DNS_HOST_REGEX.matches(lower)
    }

    /**
     * Returns `true` ONLY for loopback, RFC1918 private LAN, Tailscale CGNAT (`100.64.0.0/10`),
     * or Tailscale MagicDNS / local LAN hostnames. Rejects link-local (`169.254.0.0/16`)
     * and public internet IPs/domains.
     */
    fun isAllowedPrivateOrTailscaleHost(host: String): Boolean {
        val normalized = host.trim()
        if (normalized.isEmpty()) return false
        return isLoopbackIpv4(normalized) ||
            isRfc1918PrivateIpv4(normalized) ||
            isTailscaleCgnatIpv4(normalized) ||
            isAllowedMagicDnsOrLocalHost(normalized)
    }

    /**
     * Cleartext HTTP is permitted ONLY for opportunistic `:47991` Bridge discovery,
     * pairing, and watchdog probes against trusted local LAN or Tailscale hosts.
     */
    fun isAllowedCleartextBridgeUrl(rawUrl: String): Boolean {
        val url = rawUrl.toHttpUrlOrNull() ?: return false
        return isAllowedCleartextBridgeUrl(url)
    }

    fun isAllowedCleartextBridgeUrl(url: HttpUrl): Boolean {
        if (url.scheme != "http") return false
        if (url.port != HostProfile.DEFAULT_BRIDGE_PORT) return false
        if (!isAllowedPrivateOrTailscaleHost(url.host)) return false
        val path = url.encodedPath
        return path == BRIDGE_PING_PATH || path.startsWith(BRIDGE_PAIR_PREFIX)
    }

    /**
     * All post-pairing Vibepollo REST, cover art, and WebRTC signaling MUST use direct
     * HTTPS (`https://`) against `:47990` (or an explicitly configured HTTPS Vibepollo port)
     * validated by the `:core-client` TOFU certificate pinner.
     */
    fun isAllowedDirectVibepolloUrl(rawUrl: String): Boolean {
        val url = rawUrl.toHttpUrlOrNull() ?: return false
        return url.scheme == "https" &&
            url.port != HostProfile.DEFAULT_BRIDGE_PORT &&
            isAllowedPrivateOrTailscaleHost(url.host)
    }
}
