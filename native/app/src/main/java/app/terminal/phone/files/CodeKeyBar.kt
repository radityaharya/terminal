package app.terminal.phone.files

import android.view.HapticFeedbackConstants
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.fadingEdges
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val REPEAT_AFTER = 350L
private const val REPEAT_EVERY = 45L

/** The keys a phone’s keyboard lacks for code, in one line above it, in the look of the terminal’s. */
@Composable
internal fun CodeKeyBar(onKey: (CodeKey) -> Unit) {
    // Arrows and brackets mean the same whichever way the person’s language reads.
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        val scroll = rememberScrollState()
        Row(
            Modifier.fillMaxWidth().background(colors.background).height(48.dp).fadingEdges(scroll).horizontalScroll(scroll),
            verticalAlignment = Alignment.CenterVertically
        ) {
            for (key in CODE_KEYS) Cap(key, onKey)
        }
    }
}

/** A tap types once; an arrow that is held goes on. It takes no focus, so the keyboard stays up. */
@Composable
private fun Cap(key: CodeKey, onKey: (CodeKey) -> Unit) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    var down by remember { mutableStateOf(false) }
    val run by rememberUpdatedState {
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        onKey(key)
    }
    Box(
        Modifier.widthIn(min = 43.dp).height(48.dp)
            .clearAndSetSemantics {
                role = Role.Button
                contentDescription = key.name
                onClick {
                    run()
                    true
                }
            }
            .pointerInput(key) {
                detectTapGestures(
                    onPress = {
                        down = true
                        var repeated = false
                        val holding = if (key.move == null) {
                            null
                        } else {
                            scope.launch {
                                delay(REPEAT_AFTER)
                                repeated = true
                                while (true) {
                                    run()
                                    delay(REPEAT_EVERY)
                                }
                            }
                        }
                        val released = tryAwaitRelease()
                        holding?.cancel()
                        down = false
                        if (released && !repeated) run()
                    }
                )
            }
            .padding(horizontal = 2.dp, vertical = 3.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (down) colors.muted else Color.Transparent)
            .padding(horizontal = 2.dp),
        contentAlignment = Alignment.Center
    ) {
        Text(key.label, style = Type.mono, color = colors.foreground, maxLines = 1)
    }
}
