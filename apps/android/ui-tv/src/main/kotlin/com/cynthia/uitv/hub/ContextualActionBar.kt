package com.cynthia.uitv.hub

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.cynthia.core.api.RemoteApp
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.TvScreen
import com.cynthia.uitv.theme.CynthiaPalette

/**
 * Single gamepad/remote hint chip rendered inside the bottom-right contextual action pill bar.
 */
data class ContextualActionHint(
    val keyLabel: String,
    val actionLabel: String,
)

enum class HomeFocusZone {
    HEADER_OR_HOST,
    APP_TILE,
}

/**
 * Pure contextual hint resolver matching `packages/client-ui` `.oneui-hint-capsule`
 * and Steam Big Picture context semantics.
 */
object ContextualHintResolver {
    fun resolve(
        state: CynthiaTvUiState,
        homeFocusZone: HomeFocusZone = HomeFocusZone.HEADER_OR_HOST,
        focusedApp: RemoteApp? = null,
    ): List<ContextualActionHint> {
        // Active gameplay: completely unmounted (empty list)
        if (state.screen == TvScreen.STREAMING) {
            return if (state.launchingStream != null) {
                listOf(
                    ContextualActionHint("A", "Select"),
                    ContextualActionHint("B", "Cancel"),
                )
            } else {
                emptyList()
            }
        }

        if (state.screen == TvScreen.SETTINGS) {
            return listOf(
                ContextualActionHint("A", "Select"),
                ContextualActionHint("B", "Back"),
            )
        }

        // Hub screen: active modals take precedence over background Home focus
        if (state.addHostModal.visible) {
            return listOf(
                ContextualActionHint("A", "Select"),
                ContextualActionHint("X", "Scan LAN"),
                ContextualActionHint("B", "Back"),
            )
        }
        if (state.hasActiveHubModal) {
            return listOf(
                ContextualActionHint("A", "Select"),
                ContextualActionHint("B", "Back"),
            )
        }

        val hasHost = state.selectedHost != null
        return when (homeFocusZone) {
            HomeFocusZone.APP_TILE -> buildList {
                add(ContextualActionHint("A", if (focusedApp?.running == true) "Resume" else "Launch"))
                add(ContextualActionHint("X", if (state.hasRunningApp) "Quit App" else "Refresh"))
                if (hasHost) {
                    add(ContextualActionHint("Y", "Host Menu"))
                }
            }

            HomeFocusZone.HEADER_OR_HOST -> buildList {
                add(ContextualActionHint("A", "Select"))
                if (hasHost) {
                    add(ContextualActionHint("Y", "Host Menu"))
                }
                add(ContextualActionHint("X", "Refresh"))
            }
        }
    }
}

/**
 * Persistent bottom-right contextual gamepad action pill bar matching
 * `packages/client-ui/src/cynthia-ui/styles.css` (`.oneui-hint-capsule`).
 *
 * Non-focusable (`canFocus = false`), rendered above modal scrims on all non-gameplay screens,
 * and completely unmounted during active WebRTC streaming.
 */
@Composable
fun ContextualActionPillBar(
    hints: List<ContextualActionHint>,
    modifier: Modifier = Modifier,
) {
    if (hints.isEmpty()) return
    Row(
        modifier = modifier
            .focusProperties { canFocus = false }
            .clip(RoundedCornerShape(999.dp))
            .background(CynthiaPalette.SurfaceOverlay)
            .border(1.dp, CynthiaPalette.KeylineBorder, RoundedCornerShape(999.dp))
            .padding(horizontal = 18.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (hint in hints) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .defaultMinSize(minWidth = 26.dp)
                        .height(22.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(CynthiaPalette.SurfaceHover)
                        .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(999.dp))
                        .padding(horizontal = 7.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = hint.keyLabel,
                        fontSize = 11.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        color = CynthiaPalette.Periwinkle,
                    )
                }
                Text(
                    text = hint.actionLabel,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    color = CynthiaPalette.TextSecondary,
                )
            }
        }
    }
}
