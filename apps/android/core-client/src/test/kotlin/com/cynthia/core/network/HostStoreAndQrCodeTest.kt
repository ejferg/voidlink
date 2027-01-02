package com.cynthia.core.network

import com.cynthia.core.model.HostProfile
import com.cynthia.core.model.JsonFileHostProfileStore
import com.cynthia.core.model.SavedHostRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

class HostStoreAndQrCodeTest {

    @Test
    fun jsonFileHostProfileStorePersistsDeduplicatesAndRemovesHosts() {
        val dir = Files.createTempDirectory("cynthia-host-store-test").toFile()
        val file = dir.resolve("hosts.json")
        try {
            val store1 = JsonFileHostProfileStore(file)
            val record = SavedHostRecord(
                profile = HostProfile(id = "h1", name = "Gaming PC", hostAddress = "10.0.0.40"),
                apiToken = "tok-abc",
            )
            store1.upsertHost(record)
            // Upsert same hostAddress/port with new ID should deduplicate & update token
            store1.upsertHost(
                SavedHostRecord(
                    profile = HostProfile(id = "h2", name = "Gaming PC Updated", hostAddress = "10.0.0.40"),
                    apiToken = "tok-def",
                )
            )
            assertEquals(1, store1.listHosts().size)

            val store2 = JsonFileHostProfileStore(file)
            val loaded = store2.getHost("h1")
            assertNotNull(loaded)
            assertEquals("Gaming PC Updated", loaded?.profile?.name)
            assertEquals("tok-def", loaded?.apiToken)

            store2.removeHost("h1")
            assertTrue(JsonFileHostProfileStore(file).listHosts().isEmpty())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun qrCodeMatrixEncodesPairingUrlWithValidFinderPatterns() {
        val qr = QrCodeMatrix.encode("http://10.0.0.42:47991/pair?pin=4821")
        assertTrue(qr.version in 2..4)
        assertEquals(qr.version * 4 + 17, qr.size)
        // Top-left 7x7 finder outer border is dark, inner 5x5 ring is light, 3x3 core is dark
        assertTrue(qr.isDark(0, 0))
        assertTrue(qr.isDark(3, 3))
        assertFalse(qr.isDark(1, 1))
        assertFalse(qr.isDark(7, 7))
        // Fixed dark module at (8, size - 8)
        assertTrue(qr.isDark(8, qr.size - 8))
    }
}
