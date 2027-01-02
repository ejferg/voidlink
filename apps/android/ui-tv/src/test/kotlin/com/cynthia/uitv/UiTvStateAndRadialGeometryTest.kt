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
import kotlin.math.sin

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

    @Test
    fun radialWedgeAnglesMaintainParallelConstantLinearGapWidth() {
        val rInner = 76f
        val rOuter = 162f
        val gapPx = 6f

        val wedges4 = RadialMenuGeometry.computeParallelWedgeAngles(rInner, rOuter, gapPx, 4)
        assertEquals(4, wedges4.size)
        for (wedge in wedges4) {
            val thetaInnerDeg = (90f - wedge.innerSweepDeg) / 2f
            val thetaOuterDeg = (90f - wedge.outerSweepDeg) / 2f
            // Constant linear gap => rInner * sin(thetaInner) == rOuter * sin(thetaOuter) == gapPx / 2
            val halfGapInner = rInner * sin(Math.toRadians(thetaInnerDeg.toDouble())).toFloat()
            val halfGapOuter = rOuter * sin(Math.toRadians(thetaOuterDeg.toDouble())).toFloat()
            assertEquals(gapPx / 2f, halfGapInner, 0.02f)
            assertEquals(gapPx / 2f, halfGapOuter, 0.02f)
            // Inner angular offset must be larger than outer angular offset so divider walls stay parallel
            assertTrue(thetaInnerDeg > thetaOuterDeg)
        }

        val wedges2 = RadialMenuGeometry.computeParallelWedgeAngles(rInner, rOuter, gapPx, 2)
        assertEquals(2, wedges2.size)
        assertEquals(-90f, wedges2[0].midDeg, 0.01f)
        assertEquals(90f, wedges2[1].midDeg, 0.01f)
    }

    @Test
    fun resolvedControllerProfileFallsBackToStandardXboxWhenBlank() {
        val blank = CynthiaTvUiState(connectedControllerLabel = "   ")
        assertEquals("Standard / Xbox", blank.resolvedControllerProfileLabel)

        val razer = CynthiaTvUiState(connectedControllerLabel = "Razer Wolverine V3 Pro 8K")
        assertEquals("Razer Wolverine V3 Pro 8K", razer.resolvedControllerProfileLabel)
    }
}
