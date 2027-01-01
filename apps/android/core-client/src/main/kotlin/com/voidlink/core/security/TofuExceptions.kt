package com.voidlink.core.security

import java.security.cert.CertificateException

/**
 * Thrown (fail-closed) when connecting in strict pinned mode to a `:47990` host that has
 * no stored TOFU certificate fingerprint yet. Callers must perform explicit pairing/TOFU
 * capture and confirm trust before persisting a pin.
 */
class UntrustedHostCertificateException(
    val hostKey: String,
    val presented: CertificateIdentity,
) : CertificateException(
    "Host $hostKey has no pinned TOFU certificate (presented SHA-256: ${presented.formattedSha256})."
)

/**
 * Thrown (fail-closed) when a `:47990` host presents a certificate whose SHA-256 fingerprint
 * does not match the previously pinned certificate. Callers must surface an explicit
 * re-trust confirmation dialog rather than silently accepting the rotated certificate.
 */
class CertificateRotationException(
    val hostKey: String,
    val expectedSha256Hex: String,
    val presented: CertificateIdentity,
) : CertificateException(
    "Certificate rotated for $hostKey: expected ${CertFingerprint.formatColonHex(expectedSha256Hex)}, " +
        "received ${presented.formattedSha256}."
) {
    val expectedFormattedSha256: String
        get() = CertFingerprint.formatColonHex(expectedSha256Hex)

    fun toPrompt(): CertRotationPrompt = CertRotationPrompt(
        hostKey = hostKey,
        expectedSha256Hex = expectedSha256Hex,
        expectedFormattedSha256 = expectedFormattedSha256,
        presented = presented,
    )
}

/**
 * UI-ready state emitted when a pinned Vibepollo host rotates its `:47990` TLS certificate.
 */
data class CertRotationPrompt(
    val hostKey: String,
    val expectedSha256Hex: String,
    val expectedFormattedSha256: String,
    val presented: CertificateIdentity,
)
