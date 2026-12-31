package app.terminal.phone.terminal

import android.view.HapticFeedbackConstants
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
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
import androidx.compose.ui.geometry.Offset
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
import kotlin.math.abs
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val ARROWS = listOf(TerminalKeys.left, TerminalKeys.down, TerminalKeys.up, TerminalKeys.right)
private val ARROW_WIDTH = 38.dp

/** How far a thumb slides for each step. */
private val STEP = 13.dp

/** The arrow for a slide from where the last step was, or null while it is too short for one. */
internal fun arrowFor(slide: Offset, step: Float): TerminalKey? = when {
    maxOf(abs(slide.x), abs(slide.y)) < step -> null
    abs(slide.x) >= abs(slide.y) -> if (slide.x < 0) TerminalKeys.left else TerminalKeys.right
    else -> if (slide.y < 0) TerminalKeys.up else TerminalKeys.down
}

/**
 * The four arrows as one piece. Tapping one steps, holding it repeats, and a thumb that slides from
 * anywhere on it drags the cursor along in any direction.
 */
@Composable
fun ArrowRail(onKey: (KeyAction) -> Unit, modifier: Modifier = Modifier) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    var pressed by remember { mutableStateOf<TerminalKey?>(null) }
    val send by rememberUpdatedState { key: TerminalKey ->
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        onKey(key.action)
    }
    val gestures = Modifier.pointerInput(Unit) {
        awaitEachGesture {
            val first = awaitFirstDown()
            first.consume()
            val key = ARROWS[(first.position.x / ARROW_WIDTH.toPx()).toInt().coerceIn(ARROWS.indices)]
            pressed = key
            var sent = false
            val holding = scope.launch {
                delay(REPEAT_AFTER)
                sent = true
                while (true) {
                    send(key)
                    delay(REPEAT_EVERY)
                }
            }
            try {
                var from = first.position
                while (true) {
                    val change = awaitPointerEvent().changes.first { it.id == first.id }
                    if (!change.pressed) break
                    change.consume()
                    val slid = arrowFor(change.position - from, STEP.toPx()) ?: continue
                    holding.cancel()
                    sent = true
                    pressed = slid
                    from = change.position
                    send(slid)
                }
                if (!sent) send(key)
            } finally {
                holding.cancel()
                pressed = null
            }
        }
    }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Row(
            // The target is as high as the bar, and higher than what is drawn.
            modifier.height(52.dp).then(gestures).padding(vertical = 7.dp).clip(RoundedCornerShape(10.dp)).background(colors.muted)
        ) {
            for (key in ARROWS) Arrow(key, key == pressed) { send(key) }
        }
    }
}

@Composable
private fun Arrow(key: TerminalKey, pressed: Boolean, onPress: () -> Unit) {
    Box(
        Modifier.width(ARROW_WIDTH).fillMaxHeight().background(if (pressed) colors.input else Color.Transparent).clearAndSetSemantics {
            role = Role.Button
            contentDescription = key.name
            onClick {
                onPress()
                true
            }
        },
        contentAlignment = Alignment.Center
    ) { Text(key.label, style = Type.mono, color = colors.foreground) }
}
