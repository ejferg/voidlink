package com.voidlink.core.security

import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLHandshakeException

class TofuCertificateManagerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun generateSelfSignedVibepolloCert(commonName: String = "Vibepollo"): HeldCertificate =
        HeldCertificate.Builder()
            .commonName(commonName)
            .duration(365, TimeUnit.DAYS)
            .build()

    private fun startTlsServer(cert: HeldCertificate): MockWebServer {
        val serverCerts = HandshakeCertificates.Builder()
            .heldCertificate(cert)
            .build()
        return MockWebServer().apply {
            useHttps(serverCerts.sslSocketFactory(), false)
            start()
        }
    }

    private fun findCause(throwable: Throwable?, target: Class<out Throwable>): Throwable? {
        var cur = throwable
        while (cur != null) {
            if (target.isInstance(cur)) return cur
            cur = cur.cause
        }
        return null
    }

    @Test
    fun firstUseProbeCapturesCertWithoutAutoPersistingAndStrictModeFailsClosedBeforePin() {
        val cert1 = generateSelfSignedVibepolloCert("Vibepollo-Host-1")
        val expectedSha256 = CertFingerprint.sha256Hex(cert1.certificate)
        val server = startTlsServer(cert1)
        try {
            val host = "127.0.0.1"
            val port = server.port
            val pinStore = InMemoryCertPinStore()
            val manager = TofuCertificateManager(pinStore)

            // 1. Strict mode MUST fail closed before any pin exists.
            val strictClient = manager.createPinnedClient(host, port)
            try {
                strictClient.newCall(
                    Request.Builder().url("https://$host:$port/api/webrtc/capabilities").build()
                ).execute().close()
                fail("Expected UntrustedHostCertificateException when host has no stored pin")
            } catch (err: IOException) {
                val untrusted = findCause(err, UntrustedHostCertificateException::class.java)
                    as? UntrustedHostCertificateException
                assertNotNull("Expected UntrustedHostCertificateException cause, got $err", untrusted)
                assertEquals(expectedSha256, untrusted!!.presented.sha256Hex)
                assertNull(pinStore.getPin(HostPinKey.forEndpoint(host, port)))
            }

            // 2. Explicit pairing probe captures the leaf cert without auto-persisting it.
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"enabled":true}"""))
            val probe = manager.createPairingProbeClient(host, port)
            probe.client.newCall(
                Request.Builder()
                    .url("https://$host:$port/api/webrtc/capabilities")
                    .header("Authorization", "Bearer test-token")
                    .build()
            ).execute().use { response ->
                assertEquals(200, response.code)
            }

            val captured = probe.capturedCertificate()
            assertNotNull(captured)
            assertEquals(expectedSha256, captured!!.sha256Hex)
            assertEquals(CertFingerprint.formatColonHex(expectedSha256), captured.formattedSha256)
            assertNull("Probe must not persist pin until caller confirms", manager.getPin(host, port))

            // 3. After caller explicitly confirms & pins, pin is stored.
            val saved = manager.confirmAndPin(host, port, captured)
            assertEquals(expectedSha256, saved.sha256Hex)
            assertTrue(manager.isPinned(host, port))
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun strictPinnedHandshakeSucceedsAndPersistsAcrossJsonFileReload() {
        val cert1 = generateSelfSignedVibepolloCert("Vibepollo-LAN")
        val expectedSha256 = CertFingerprint.sha256Hex(cert1.certificate)
        val server = startTlsServer(cert1)
        try {
            val host = "127.0.0.1"
            val port = server.port
            val pinFile = File(tempFolder.root, "tofu-pins.json")

            // Persist pin via JsonFileCertPinStore.
            val writerStore = JsonFileCertPinStore(pinFile)
            val writerManager = TofuCertificateManager(writerStore, clockEpochMs = { 1_700_000_000_000L })
            writerManager.confirmAndPin(host, port, CertFingerprint.extractIdentity(cert1.certificate))

            // Reload from disk in a brand-new store & manager instance.
            val reloadedStore = JsonFileCertPinStore(pinFile)
            val reloadedManager = TofuCertificateManager(reloadedStore)
            val persistedPin = reloadedManager.getPin(host, port)
            assertNotNull(persistedPin)
            assertEquals(expectedSha256, persistedPin!!.sha256Hex)
            assertEquals(1_700_000_000_000L, persistedPin.pinnedAtEpochMs)

            // Valid pinned handshake succeeds even with self-signed CN != 127.0.0.1.
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"apps":[]}"""))
            val strictClient = reloadedManager.createPinnedClient(host, port)
            strictClient.newCall(
                Request.Builder().url("https://$host:$port/api/apps").build()
            ).execute().use { response ->
                assertEquals(200, response.code)
                assertEquals("""{"apps":[]}""", response.body?.string())
            }
            assertNull(reloadedManager.pendingRotation.value)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun detectsCertificateRotationFailsClosedAndSupportsExplicitReTrust() {
        val cert1 = generateSelfSignedVibepolloCert("Vibepollo-Old")
        val cert2 = generateSelfSignedVibepolloCert("Vibepollo-Rotated")
        val sha1 = CertFingerprint.sha256Hex(cert1.certificate)
        val sha2 = CertFingerprint.sha256Hex(cert2.certificate)
        assertNotEquals(sha1, sha2)

        val server = startTlsServer(cert2)
        try {
            val host = "127.0.0.1"
            val port = server.port
            val hostKey = HostPinKey.forEndpoint(host, port)
            val pinStore = InMemoryCertPinStore()
            val manager = TofuCertificateManager(pinStore)

            // Pre-pin cert1 (simulating an existing paired host whose cert later rotated to cert2).
            manager.confirmAndPin(host, port, CertFingerprint.extractIdentity(cert1.certificate))

            var callbackPrompt: CertRotationPrompt? = null
            val strictClient = manager.createPinnedClient(host, port) { prompt ->
                callbackPrompt = prompt
            }

            // 1. Connecting to cert2 MUST fail closed and emit a CertRotationPrompt.
            try {
                strictClient.newCall(
                    Request.Builder().url("https://$host:$port/api/session/status").build()
                ).execute().close()
                fail("Expected CertificateRotationException on rotated server certificate")
            } catch (err: IOException) {
                assertTrue("Expected SSLHandshakeException, got $err", err is SSLHandshakeException)
                val rotationErr = findCause(err, CertificateRotationException::class.java)
                    as? CertificateRotationException
                assertNotNull("Expected CertificateRotationException cause, got $err", rotationErr)
                assertEquals(sha1, rotationErr!!.expectedSha256Hex)
                assertEquals(sha2, rotationErr.presented.sha256Hex)
            }

            val emittedPrompt = manager.pendingRotation.value
            assertNotNull(emittedPrompt)
            assertEquals(emittedPrompt, callbackPrompt)
            assertEquals(hostKey, emittedPrompt!!.hostKey)
            assertEquals(sha1, emittedPrompt.expectedSha256Hex)
            assertEquals(sha2, emittedPrompt.presented.sha256Hex)

            // 2. Rejecting rotation preserves the original pin intact and clears the prompt.
            manager.rejectRotation(hostKey)
            assertNull(manager.pendingRotation.value)
            assertEquals(sha1, manager.getPin(host, port)?.sha256Hex)

            // 3. Subsequent attempt still fails closed until user explicitly approves rotation.
            try {
                strictClient.newCall(
                    Request.Builder().url("https://$host:$port/api/session/status").build()
                ).execute().close()
                fail("Expected continued failure after rotation rejection")
            } catch (_: SSLHandshakeException) {
                // Expected.
            }
            val promptToApprove = manager.pendingRotation.value
            assertNotNull(promptToApprove)

            // 4. Explicit approval updates the stored pin and unblocks subsequent HTTPS calls.
            manager.approveRotation(promptToApprove!!)
            assertNull(manager.pendingRotation.value)
            assertEquals(sha2, manager.getPin(host, port)?.sha256Hex)

            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"activeSessions":0}"""))
            strictClient.newCall(
                Request.Builder().url("https://$host:$port/api/session/status").build()
            ).execute().use { response ->
                assertEquals(200, response.code)
                assertEquals("""{"activeSessions":0}""", response.body?.string())
            }
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun rejectsPublicHostsCleartextSchemesAndCrossHostRedirects() {
        val manager = TofuCertificateManager(InMemoryCertPinStore())

        // Public host rejected at client construction.
        try {
            manager.createPinnedClient("8.8.8.8", 47990)
            fail("Expected IllegalArgumentException for public IP")
        } catch (_: IllegalArgumentException) {
            // Expected.
        }

        val client = manager.createPinnedClient("10.0.0.40", 47990)

        // Cleartext HTTP rejected by interceptor.
        try {
            client.newCall(Request.Builder().url("http://10.0.0.40:47990/api/apps").build())
                .execute()
                .close()
            fail("Expected IOException for cleartext HTTP on TOFU client")
        } catch (err: IOException) {
            assertTrue(err.message.orEmpty().contains("cleartext", ignoreCase = true))
        }

        // Cross-host request rejected by interceptor.
        try {
            client.newCall(Request.Builder().url("https://10.0.0.99:47990/api/apps").build())
                .execute()
                .close()
            fail("Expected IOException for cross-host request on bound TOFU client")
        } catch (err: IOException) {
            assertTrue(err.message.orEmpty().contains("refused request", ignoreCase = true))
        }
    }

    @Test
    fun normalizesAndFormatsSha256Fingerprints() {
        val raw = "A1:b2:C3:d4:E5:f6:07:18:29:3a:4b:5c:6d:7e:8f:90:" +
            "a1:b2:c3:d4:e5:f6:07:18:29:3a:4b:5c:6d:7e:8f:90"
        val normalized = CertFingerprint.normalizeSha256(raw)
        assertEquals(
            "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
            normalized,
        )
        assertEquals(raw.uppercase(), CertFingerprint.formatColonHex(normalized!!))
        assertNull(CertFingerprint.normalizeSha256("not-a-valid-sha256"))
        assertEquals("gaming-pc.tail1234.ts.net:47990", HostPinKey.forEndpoint("Gaming-PC.tail1234.ts.net.", 47990))
    }
}
