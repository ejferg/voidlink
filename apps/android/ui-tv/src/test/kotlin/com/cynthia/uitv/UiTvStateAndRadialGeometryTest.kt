package com.cynthia.uitv

import com.cynthia.core.model.StreamProfileType
import com.cynthia.uitv.state.BitrateStepCatalog
import com.cynthia.uitv.state.PcShortcutCatalog
import com.cynthia.uitv.state.RadialMenuGeometry
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.state.TvScreen
import com.cynthia.uitv.state.CynthiaTvUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UiTvStateAndRadialGeometryTest {

    @Test
    fun radialMenuGeometryMapsAll4WedgesAnd2WedgeSubRingWithDeadzone() {
        // Inside 0.35 deadzone returns -1
        assertEquals(-1, RadialMenuGeometry.selectSectorFromVector(0.1f, 0.2f, 4))

        // 4-wedge ring: 0=Top, 1=Right, 2=Bottom, 3=Left
        assertEquals(0, RadialMenuGeometry.selectSectorFromVector(0.0f, -0.9f, 4))
        assertEquals(1, RadialMenuGeometry.selectSectorFromVector(0.9f, 0.0f, 4))
        assertEquals(2, RadialMenuGeometry.selectSectorFromVector(0.0f, 0.9f, 4))
        assertEquals(3, RadialMenuGeometry.selectSectorFromVector(-0.9f, 0.0f, 4))

        // 2-wedge Disconnect/Quit sub-ring: 0=Top, 1=Bottom
        assertEquals(0, RadialMenuGeometry.selectSectorFromVector(0.0f, -0.8f, 2))
        assertEquals(1, RadialMenuGeometry.selectSectorFromVector(0.0f, 0.8f, 2))
    }

    @Test
    fun pcShortcutCatalogAndBitrateStepsMatchCynthiaContracts() {
        assertEquals(8, PcShortcutCatalog.WINDOWS_SHORTCUTS.size)
        val altF4 = PcShortcutCatalog.WINDOWS_SHORTCUTS.first { it.id == "alt-f4" }
        assertTrue(altF4.danger)
        assertEquals(listOf("AltLeft", "F4"), altF4.domCodes)

        val gige = BitrateStepCatalog.stepsFor(StreamProfileType.LOCAL_GIGE)
        assertEquals(150_000, gige.last())

        val wan = BitrateStepCatalog.stepsFor(StreamProfileType.REMOTE_TAILSCALE_WAN)
        assertEquals(25_000, wan.first())
        assertEquals(55_000, wan.last())

        val streamingState = CynthiaTvUiState(screen = TvScreen.STREAMING, activeOverlay = StreamOverlay.NONE)
        assertTrue(streamingState.isStreaming)
        assertFalse(streamingState.activeOverlay != StreamOverlay.NONE)
    }
}
