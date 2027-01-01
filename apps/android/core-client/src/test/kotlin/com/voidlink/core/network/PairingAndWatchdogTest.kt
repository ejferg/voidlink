package com.voidlink.core.network

import com.voidlink.core.api.CoverArtPolicy
import com.voidlink.core.model.StreamProfileType
import com.voidlink.core.security.CertFingerprint
import com.voidlink.core.security.InMemoryCertPinStore
import com.voidlink.core.security.TofuCertificateManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.ServerSocket
import java.util.concurrent.TimeUnit

class PairingAndWatchdogTest {

    private fun generateCert(cn: String = "Vibepollo"): HeldCertificate =
        HeldCertificate.Builder().commonName(cn).duration(365, TimeUnit.DAYS).build()

    private fun startTlsServer(cert: HeldCertificate): MockWebServer {
        val certs = HandshakeCertificates.Builder().heldCertificate(cert).build()
        return MockWebServer().apply {
            useHttps(certs.sslSocketFactory(), false)
            start()
        }
    }

    private fun allocateClosedPort(): Int {
        ServerSocket(0).use { sock -> return sock.localPort }
    }

    @Test
    fun bridgeQrPairingThenImmediateDirect47990TofuCapture() = runTest {
        val bridgeServer = MockWebServer().apply { start() }
        val hostCert = generateCert("Vibepollo-Gaming-PC")
        val vibepolloServer = startTlsServer(hostCert)
        try {
            val pairingClient = BridgePairingClient(
                httpClient = BridgePairingClient.defaultPairingClient(),
                ioDispatcher = Dispatchers.IO,
                json = Json { ignoreUnknownKeys = true; encodeDefaults = true },
                allowLoopbackTestPort = true,
            )
            val tofuManager = TofuCertificateManager(InMemoryCertPinStore())
            val coordinator = HostOnboardingCoordinator(tofuManager)

            bridgeServer.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """
                    {
                      "deviceCode": "dev-code-256bit",
                      "pin": "4821",
                      "expiresIn": 300,
                      "pollIntervalMs": 2000,
                      "hostName": "RTX-Gaming-PC",
                      "verificationUrl": "http://127.0.0.1:${bridgeServer.port}/pair",
                      "verificationUrlComplete": "http://127.0.0.1:${bridgeServer.port}/pair?pin=4821",
                      "hasSavedHostToken": true
                    }
                    """.trimIndent()
                )
            )
            bridgeServer.enqueue(
                MockResponse().setResponseCode(200).setBody("""{"status":"pending","expiresIn":296}""")
            )
            bridgeServer.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"status":"approved","token":"scoped-bearer-xyz","hostName":"RTX-Gaming-PC"}"""
                )
            )

            // 1. Start pairing on Bridge
            val started = pairingClient.startPairing("127.0.0.1", bridgePort = bridgeServer.port)
            assertTrue(started is PairStartResult.Started)
            val session = (started as PairStartResult.Started).session
            assertEquals("4821", session.pin)
            assertEquals("dev-code-256bit", session.deviceCode)

            // 2. Poll pending -> approved
            val pending = pairingClient.pollPairing("127.0.0.1", session.deviceCode, bridgeServer.port)
            assertTrue(pending is PairPollResult.Pending)
            val approved = pairingClient.pollPairing("127.0.0.1", session.deviceCode, bridgeServer.port)
            assertTrue(approved is PairPollResult.Approved)
            val approval = approved as PairPollResult.Approved

            // 3. Immediately probe direct :47990 with Bearer token and pin leaf X.509 cert
            vibepolloServer.enqueue(
                MockResponse().setResponseCode(200).setBody("""{"enabled":true,"availability":{"state":"ready"}}""")
            )
            val onboarded = coordinator.completeWithBearerToken(
                host = "127.0.0.1",
                apiToken = approval.token,
                displayName = approval.hostName,
                vibepolloPort = vibepolloServer.port,
                bridgePort = bridgeServer.port,
            )
            assertTrue(onboarded is OnboardingResult.Paired)
            val paired = onboarded as OnboardingResult.Paired
            val expectedSha = CertFingerprint.sha256Hex(hostCert.certificate)
            assertEquals(expectedSha, paired.pinnedCertificate.sha256Hex)
            assertEquals(expectedSha, paired.hostProfile.pinnedCertSha256)
            assertEquals("RTX-Gaming-PC", paired.hostProfile.name)
            assertTrue(tofuManager.isPinned("127.0.0.1", vibepolloServer.port))

            val capReq = vibepolloServer.takeRequest()
            assertEquals("/api/webrtc/capabilities", capReq.path)
            assertEquals("Bearer scoped-bearer-xyz", capReq.getHeader("Authorization"))
        } finally {
            bridgeServer.shutdown()
            vibepolloServer.shutdown()
        }
    }

    @Test
    fun bridgeFreeDirect47990CredentialsMintsScopedTokenAndPinsCert() = runTest {
        val hostCert = generateCert("Vibepollo-Direct")
        val vibepolloServer = startTlsServer(hostCert)
        try {
            val tofuManager = TofuCertificateManager(InMemoryCertPinStore())
            val coordinator = HostOnboardingCoordinator(tofuManager)

            vibepolloServer.enqueue(
                MockResponse().setResponseCode(200).setBody("""{"token":"minted-scoped-token-99"}""")
            )
            vibepolloServer.enqueue(
                MockResponse().setResponseCode(200).setBody("""{"enabled":true}""")
            )

            val result = coordinator.completeWithCredentials(
                host = "127.0.0.1",
                username = "admin",
                password = "secret",
                displayName = "Direct Host",
                vibepolloPort = vibepolloServer.port,
            )
            assertTrue(result is OnboardingResult.Paired)
            val paired = result as OnboardingResult.Paired
            assertEquals("minted-scoped-token-99", paired.apiToken)
            assertEquals(CertFingerprint.sha256Hex(hostCert.certificate), paired.pinnedCertificate.sha256Hex)

            val mintReq = vibepolloServer.takeRequest()
            assertEquals("POST", mintReq.method)
            assertEquals("/api/token", mintReq.path)
            assertTrue(mintReq.getHeader("Authorization").orEmpty().startsWith("Basic "))
            assertTrue(mintReq.body.readUtf8().contains("/api/webrtc/sessions"))

            val verifyReq = vibepolloServer.takeRequest()
            assertEquals("GET", verifyReq.method)
            assertEquals("/api/webrtc/capabilities", verifyReq.path)
            assertEquals("Bearer minted-scoped-token-99", verifyReq.getHeader("Authorization"))
        } finally {
            vibepolloServer.shutdown()
        }
    }

    @Test
    fun watchdogDistinguishesDirectOnlineBridgeUpVibepolloDownAndHostAsleep() = runTest {
        val cert1 = generateCert("Vibepollo-1")
        val cert2 = generateCert("Vibepollo-Rotated")
        val vibepolloServer = startTlsServer(cert1)
        val bridgeServer = MockWebServer().apply { start() }
        val closedPort = allocateClosedPort()
        try {
            val tofuManager = TofuCertificateManager(InMemoryCertPinStore())
            tofuManager.confirmAndPin("127.0.0.1", vibepolloServer.port, CertFingerprint.extractIdentity(cert1.certificate))
            tofuManager.confirmAndPin("127.0.0.1", closedPort, CertFingerprint.extractIdentity(cert1.certificate))

            val scanner = LanBridgeScanner(
                httpClient = LanBridgeScanner.defaultScannerClient(500L),
                ioDispatcher = Dispatchers.IO,
                json = Json { ignoreUnknownKeys = true },
                allowLoopbackTestPort = true,
            )
            val watchdog = RemoteHostWatchdog(tofuManager, scanner)

            // 1. Direct :47990 online (even when Bridge port is closed/stopped!)
            vibepolloServer.enqueue(MockResponse().setResponseCode(200).setBody("""{"activeSessions":0}"""))
            val online = watchdog.checkHost(
                host = "127.0.0.1",
                apiToken = "tok",
                vibepolloPort = vibepolloServer.port,
                bridgePort = closedPort,
            )
            assertTrue("Expected OnlineDirect, got $online", online is HostWatchdogStatus.OnlineDirect)

            // 2. Direct :47990 down, Bridge :47991 up reporting Vibepollo unreachable
            bridgeServer.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"bridge":"ok","vibepollo":{"reachable":false,"port":47990,"reason":"ECONNREFUSED"},"hostname":"GamingPC","port":${bridgeServer.port}}"""
                )
            )
            val bridgeUp = watchdog.checkHost(
                host = "127.0.0.1",
                apiToken = "tok",
                vibepolloPort = closedPort,
                bridgePort = bridgeServer.port,
            )
            assertTrue("Expected BridgeUpVibepolloDown, got $bridgeUp", bridgeUp is HostWatchdogStatus.BridgeUpVibepolloDown)
            assertEquals("ECONNREFUSED", (bridgeUp as HostWatchdogStatus.BridgeUpVibepolloDown).reason)

            // 3. Both :47990 and :47991 unreachable -> HostAsleepOrUnreachable (WoL candidate)
            val asleep = watchdog.checkHost(
                host = "127.0.0.1",
                apiToken = "tok",
                vibepolloPort = closedPort,
                bridgePort = closedPort,
            )
            assertTrue("Expected HostAsleepOrUnreachable, got $asleep", asleep is HostWatchdogStatus.HostAsleepOrUnreachable)
            assertTrue((asleep as HostWatchdogStatus.HostAsleepOrUnreachable).wolCandidate)

            // 4. Rotated cert on :47990 -> CertificateRotated (does NOT misclassify as asleep)
            val rotatedServer = startTlsServer(cert2)
            try {
                tofuManager.confirmAndPin("127.0.0.1", rotatedServer.port, CertFingerprint.extractIdentity(cert1.certificate))
                val rotated = watchdog.checkHost(
                    host = "127.0.0.1",
                    apiToken = "tok",
                    vibepolloPort = rotatedServer.port,
                    bridgePort = closedPort,
                )
                assertTrue("Expected CertificateRotated, got $rotated", rotated is HostWatchdogStatus.CertificateRotated)
            } finally {
                rotatedServer.shutdown()
            }
        } finally {
            vibepolloServer.shutdown()
            bridgeServer.shutdown()
        }
    }

    @Test
    fun tailscaleNormalizationLanSubnetsAndLowRamCoverBudget() {
        val tsIp = TailscaleHostClassifier.normalizeManualInput("100.88.12.34")
        assertNotNull(tsIp)
        assertEquals(HostConnectionRoute.DIRECT_TAILSCALE, tsIp!!.route)
        assertEquals(StreamProfileType.REMOTE_TAILSCALE_WAN, tsIp.suggestedProfile)
        assertEquals(47990, tsIp.vibepolloPort)

        val magicDns = TailscaleHostClassifier.normalizeManualInput("https://gaming-pc.tail9a1b.ts.net:47990")
        assertNotNull(magicDns)
        assertEquals("gaming-pc.tail9a1b.ts.net", magicDns!!.hostAddress)
        assertEquals(HostConnectionRoute.DIRECT_TAILSCALE, magicDns.route)

        // Bridge URL pasted manually normalizes to direct :47990 Vibepollo port
        val lanFromBridge = TailscaleHostClassifier.normalizeManualInput("http://10.0.0.40:47991/pair")
        assertNotNull(lanFromBridge)
        assertEquals("10.0.0.40", lanFromBridge!!.hostAddress)
        assertEquals(47990, lanFromBridge.vibepolloPort)
        assertEquals(HostConnectionRoute.DIRECT_LAN, lanFromBridge.route)
        assertEquals(StreamProfileType.LOCAL_GIGE, lanFromBridge.suggestedProfile)

        assertNull(TailscaleHostClassifier.normalizeManualInput("https://example.com:47990"))

        val subnets = LanBridgeScanner.buildCandidateSubnets(listOf("10.0.0.40", "192.168.50.10"))
        assertEquals("10.0.0", subnets[0])
        assertEquals("192.168.50", subnets[1])
        val interleaved = LanBridgeScanner.buildInterleavedPriorityIps(listOf("10.0.0", "192.168.1"))
        assertEquals("10.0.0.1", interleaved[0])
        assertEquals("192.168.1.1", interleaved[1])

        // 2 GB 2019 Shield Cylinder gets 16 MiB cap; >=3 GB devices get 24 MiB cap.
        assertEquals(CoverArtPolicy.LOW_RAM_MEMORY_CACHE_BYTES, CoverArtPolicy.calculateMemoryCacheBytes(2048L))
        assertEquals(CoverArtPolicy.STANDARD_MEMORY_CACHE_BYTES, CoverArtPolicy.calculateMemoryCacheBytes(4096L))
    }
}
