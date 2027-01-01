package com.voidlink.core.security

import java.security.MessageDigest
import java.security.cert.X509Certificate

/**
 * Immutable summary of a peer X.509 leaf certificate presented by a Vibepollo `:47990` host.
 */
data class CertificateIdentity(
    /** Canonical 64-character lowercase hex SHA-256 digest of the DER-encoded leaf certificate. */
    val sha256Hex: String,
    /** Human-readable uppercase colon-delimited SHA-256 fingerprint (`AA:BB:...`) for UI dialogs. */
    val formattedSha256: String,
    val subjectDn: String,
    val issuerDn: String,
    val notBeforeEpochMs: Long,
    val notAfterEpochMs: Long,
)

object CertFingerprint {
    private val HEX_64_REGEX = Regex("^[0-9a-f]{64}$")

    /**
     * Normalizes a SHA-256 fingerprint string (with or without colons/spaces/uppercase)
     * into a canonical 64-character lowercase hex string, or returns `null` if invalid.
     */
    fun normalizeSha256(raw: String): String? {
        val cleaned = raw.trim().replace(":", "").replace(" ", "").lowercase()
        return if (HEX_64_REGEX.matches(cleaned)) cleaned else null
    }

    /**
     * Formats a canonical 64-character hex SHA-256 string as uppercase colon-delimited pairs
     * (e.g. `A1:B2:C3:...`) for clear verification in TV re-trust dialogs.
     */
    fun formatColonHex(rawSha256: String): String {
        val normalized = normalizeSha256(rawSha256)
            ?: throw IllegalArgumentException("Invalid SHA-256 fingerprint")
        return normalized.uppercase().chunked(2).joinToString(":")
    }

    /** Computes the canonical 64-char lowercase hex SHA-256 fingerprint of an [X509Certificate]. */
    fun sha256Hex(certificate: X509Certificate): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(certificate.encoded)
        val chars = CharArray(digest.size * 2)
        val hexDigits = "0123456789abcdef"
        for (i in digest.indices) {
            val v = digest[i].toInt() and 0xFF
            chars[i * 2] = hexDigits[v ushr 4]
            chars[i * 2 + 1] = hexDigits[v and 0x0F]
        }
        return String(chars)
    }

    /** Extracts a [CertificateIdentity] from a peer leaf [X509Certificate]. */
    fun extractIdentity(certificate: X509Certificate): CertificateIdentity {
        val sha256 = sha256Hex(certificate)
        return CertificateIdentity(
            sha256Hex = sha256,
            formattedSha256 = formatColonHex(sha256),
            subjectDn = certificate.subjectX500Principal?.name.orEmpty(),
            issuerDn = certificate.issuerX500Principal?.name.orEmpty(),
            notBeforeEpochMs = certificate.notBefore?.time ?: 0L,
            notAfterEpochMs = certificate.notAfter?.time ?: 0L,
        )
    }
}
