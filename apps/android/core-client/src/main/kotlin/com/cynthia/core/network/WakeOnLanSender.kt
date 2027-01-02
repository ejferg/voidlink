package com.cynthia.core.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

/**
 * Pure Kotlin Wake-on-LAN (WoL) UDP Magic Packet builder & sender (`:core-client`).
 * Sends standard 102-byte magic packet (`6x 0xFF` + `16x MAC`) to `255.255.255.255:9`
 * and (for IPv4 LAN hosts) the `/24` subnet broadcast address.
 */
object WakeOnLanSender {
    private val MAC_REGEX = Regex("^([0-9A-Fa-f]{2}[:-]?){5}[0-9A-Fa-f]{2}$")

    fun normalizeMacAddress(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || !MAC_REGEX.matches(trimmed)) return null
        val hex = trimmed.replace(":", "").replace("-", "").uppercase()
        if (hex.length != 12) return null
        return hex.chunked(2).joinToString(":")
    }

    fun buildMagicPacket(macAddress: String): ByteArray? {
        val normalized = normalizeMacAddress(macAddress) ?: return null
        val macBytes = normalized.split(":").map { it.toInt(16).toByte() }.toByteArray()
        val packet = ByteArray(6 + 16 * 6)
        for (i in 0 until 6) {
            packet[i] = 0xFF.toByte()
        }
        for (rep in 0 until 16) {
            System.arraycopy(macBytes, 0, packet, 6 + rep * 6, 6)
        }
        return packet
    }

    suspend fun sendMagicPacket(
        macAddress: String,
        hostAddress: String? = null,
        port: Int = 9,
    ): Result<String> = withContext(Dispatchers.IO) {
        val normalized = normalizeMacAddress(macAddress)
            ?: return@withContext Result.failure(IllegalArgumentException("Invalid MAC address format (expected AA:BB:CC:DD:EE:FF)."))
        val payload = buildMagicPacket(normalized)
            ?: return@withContext Result.failure(IllegalArgumentException("Unable to encode WoL packet."))

        runCatching {
            val targets = LinkedHashSet<String>()
            targets.add("255.255.255.255")
            val ipv4 = hostAddress?.trim().orEmpty()
            val parts = ipv4.split(".")
            if (parts.size == 4 && parts.all { it.toIntOrNull() in 0..255 }) {
                targets.add("${parts[0]}.${parts[1]}.${parts[2]}.255")
            }

            DatagramSocket().use { socket ->
                socket.broadcast = true
                for (target in targets) {
                    val addr = InetAddress.getByName(target)
                    val dp = DatagramPacket(payload, payload.size, addr, port)
                    socket.send(dp)
                }
            }
            "Sent Wake-on-LAN magic packet to $normalized."
        }
    }
}
