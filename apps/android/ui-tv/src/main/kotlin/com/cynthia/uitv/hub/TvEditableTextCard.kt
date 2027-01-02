package com.cynthia.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Text
import com.cynthia.uitv.theme.CynthiaPalette

/**
 * Two-Stage Press-to-Edit focusable TV text input card.
 *
 * Prevents gamepad/D-pad focus traps caused by placing raw `OutlinedTextField` / `BasicTextField`
 * directly in the TV focus graph:
 * - **Stage 1 (`isEditing = false`):** Focusable TV card only (zero text caret in traversal).
 *   `DPAD_LEFT`, `DPAD_RIGHT`, `DPAD_UP`, `DPAD_DOWN` move freely to sibling fields and buttons
 *   (`Scan LAN`, `Save`, etc.). Pressing `A` / `DPAD_CENTER` enters Stage 2.
 * - **Stage 2 (`isEditing = true`):** Mounts and focuses `BasicTextField` with soft keyboard.
 *   Pressing `B` / `Back` / `Escape` or `IME Done` / `IME Next` hides the keyboard, calls
 *   `focusManager.clearFocus()`, exits edit mode, and restores focus cleanly to the outer card.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun TvEditableTextCard(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    isPassword: Boolean = false,
) {
    var isEditing by remember { mutableStateOf(false) }
    var outerFocused by remember { mutableStateOf(false) }
    var restoreOuterFocus by remember { mutableStateOf(false) }

    val outerFocusRequester = remember { FocusRequester() }
    val inputFocusRequester = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val keyboardController = LocalSoftwareKeyboardController.current

    fun exitEditing() {
        keyboardController?.hide()
        focusManager.clearFocus(force = true)
        isEditing = false
        restoreOuterFocus = true
    }

    LaunchedEffect(isEditing) {
        if (isEditing) {
            runCatching { inputFocusRequester.requestFocus() }
            keyboardController?.show()
        }
    }

    LaunchedEffect(restoreOuterFocus, isEditing) {
        if (!isEditing && restoreOuterFocus) {
            restoreOuterFocus = false
            runCatching { outerFocusRequester.requestFocus() }
        }
    }

    if (!isEditing) {
        val displayValue = when {
            value.isEmpty() -> placeholder
            isPassword -> "•".repeat(value.length.coerceAtMost(24))
            else -> value
        }
        Card(
            onClick = { isEditing = true },
            modifier = modifier
                .focusRequester(outerFocusRequester)
                .onFocusChanged { outerFocused = it.isFocused },
            shape = CardDefaults.shape(RoundedCornerShape(14.dp)),
            colors = CardDefaults.colors(
                containerColor = CynthiaPalette.BgSurfaceDeep,
                focusedContainerColor = CynthiaPalette.SurfaceHover,
            ),
            border = CardDefaults.border(
                border = Border(BorderStroke(1.dp, CynthiaPalette.BorderSubtle)),
                focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
            ),
            glow = CardDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
            scale = CardDefaults.scale(focusedScale = 1.02f),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = label,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (outerFocused) CynthiaPalette.Periwinkle else CynthiaPalette.TextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (outerFocused) {
                        Text(
                            text = "OK to edit",
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            color = CynthiaPalette.Periwinkle,
                            maxLines = 1,
                        )
                    }
                }
                Text(
                    text = displayValue.ifEmpty { "—" },
                    fontSize = 15.sp,
                    fontWeight = if (value.isNotEmpty()) FontWeight.Medium else FontWeight.Normal,
                    color = if (value.isNotEmpty()) CynthiaPalette.TextPrimary else CynthiaPalette.TextMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    } else {
        Column(
            modifier = modifier
                .clip(RoundedCornerShape(14.dp))
                .background(CynthiaPalette.SurfaceHover)
                .border(2.dp, CynthiaPalette.Periwinkle, RoundedCornerShape(14.dp))
                .padding(horizontal = 14.dp, vertical = 10.dp)
                .onPreviewKeyEvent { ev ->
                    if (ev.type == KeyEventType.KeyDown &&
                        (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                    ) {
                        exitEditing()
                        true
                    } else {
                        false
                    }
                },
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "$label (Editing)",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = CynthiaPalette.Periwinkle,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = "Back / Done to exit",
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.TextSecondary,
                    maxLines = 1,
                )
            }
            Box(modifier = Modifier.fillMaxWidth()) {
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    singleLine = true,
                    textStyle = TextStyle(
                        color = CynthiaPalette.TextPrimary,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Medium,
                    ),
                    cursorBrush = SolidColor(CynthiaPalette.Periwinkle),
                    visualTransformation = if (isPassword) {
                        PasswordVisualTransformation()
                    } else {
                        VisualTransformation.None
                    },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(
                        onDone = { exitEditing() },
                        onNext = { exitEditing() },
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .focusRequester(inputFocusRequester),
                )
                if (value.isEmpty() && placeholder.isNotEmpty()) {
                    Text(
                        text = placeholder,
                        fontSize = 15.sp,
                        color = CynthiaPalette.TextMuted,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}
