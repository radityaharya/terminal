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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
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
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowDown
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.ArrowRight
import com.composables.icons.lucide.ArrowUp
import com.composables.icons.lucide.Lucide
import kotlin.math.abs
import kotlin.math.sign
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

internal val ARROWS = listOf(TerminalKeys.left, TerminalKeys.down, TerminalKeys.up, TerminalKeys.right)

/** How far a thumb slides for each step. */
private val STEP = 13.dp

/** What a slide of the thumb comes to: an arrow, how many times, and the part of the slide that this used up. */
internal data class Slide(val key: TerminalKey, val times: Int, val used: Offset)

/** The steps in a slide from where the last one ended, or null while it is too short for any. */
internal fun slideOf(moved: Offset, step: Float): Slide? {
    val sideways = abs(moved.x) >= abs(moved.y)
    val along = if (sideways) moved.x else moved.y
    val times = (abs(along) / step).toInt()
    if (times == 0) return null
    val key = when {
        sideways -> if (along < 0) TerminalKeys.left else TerminalKeys.right
        else -> if (along < 0) TerminalKeys.up else TerminalKeys.down
    }
    // What is left over along the way counts for the next step. What strayed across it doesn't.
    val used = sign(along) * times * step
    return Slide(key, times, if (sideways) Offset(used, moved.y) else Offset(moved.x, used))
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
            val key = ARROWS[(first.position.x / size.width * ARROWS.size).toInt().coerceIn(ARROWS.indices)]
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
                do {
                    val change = awaitPointerEvent().changes.first { it.id == first.id }
                    change.consume()
                    // A quick thumb is well past the last step by the time it lifts, so that counts too.
                    slideOf(change.position - from, STEP.toPx())?.let { slide ->
                        holding.cancel()
                        sent = true
                        pressed = slide.key
                        from += slide.used
                        repeat(slide.times) { send(slide.key) }
                    }
                } while (change.pressed)
                if (!sent) send(key)
            } finally {
                holding.cancel()
                pressed = null
            }
        }
    }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Row(modifier.height(48.dp).then(gestures)) { for (key in ARROWS) Arrow(key, key == pressed, Modifier.weight(1f)) { send(key) } }
    }
}

private val ICONS = mapOf(
    TerminalKeys.left to Lucide.ArrowLeft,
    TerminalKeys.down to Lucide.ArrowDown,
    TerminalKeys.up to Lucide.ArrowUp,
    TerminalKeys.right to Lucide.ArrowRight
)

@Composable
private fun Arrow(key: TerminalKey, pressed: Boolean, modifier: Modifier, onPress: () -> Unit) {
    Box(
        modifier.fillMaxHeight().padding(horizontal = 2.dp, vertical = 6.dp).clip(RoundedCornerShape(8.dp))
            .background(if (pressed) colors.input else Color.Transparent).clearAndSetSemantics {
                role = Role.Button
                contentDescription = key.name
                onClick {
                    onPress()
                    true
                }
            },
        contentAlignment = Alignment.Center
    ) { Icon(ICONS.getValue(key), null, Modifier.size(18.dp), tint = colors.foreground) }
}
