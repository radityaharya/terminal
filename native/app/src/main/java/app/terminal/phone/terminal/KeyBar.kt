package app.terminal.phone.terminal

import android.view.HapticFeedbackConstants
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.fadingEdges
import com.composables.icons.lucide.Keyboard
import com.composables.icons.lucide.LayoutGrid
import com.composables.icons.lucide.Lucide
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val KEYS_IN_ROW = 5

internal const val REPEAT_AFTER = 350L
internal const val REPEAT_EVERY = 45L

/** The keys a phone's keyboard lacks, in one line above it. The arrows never scroll away. The last button swaps in [KeyPanel]. */
@Composable
fun KeyBar(
    isLatched: (KeyAction) -> Boolean,
    panelOpen: Boolean,
    onPanel: () -> Unit,
    onKey: (KeyAction) -> Unit,
    modifier: Modifier = Modifier
) {
    HorizontalDivider(color = colors.border)
    Row(modifier.fillMaxWidth().background(colors.panel).height(52.dp), verticalAlignment = Alignment.CenterVertically) {
        val scroll = rememberScrollState()
        Row(Modifier.weight(1f).fadingEdges(scroll, 20.dp).horizontalScroll(scroll).padding(start = 4.dp)) {
            for (key in TerminalKeys.bar) KeyCap(key, isLatched(key.action), onKey, Modifier.widthIn(min = 44.dp), flat = true)
        }
        ArrowRail(onKey)
        IconAction(if (panelOpen) Lucide.Keyboard else Lucide.LayoutGrid, if (panelOpen) "Back to the keyboard" else "More keys", onPanel)
    }
}

/** Shortcuts, symbols and function keys, where the keyboard was. */
@Composable
fun KeyPanel(onKey: (KeyAction) -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxSize().background(colors.panel).verticalScroll(rememberScrollState()).padding(horizontal = 4.dp, vertical = 8.dp)
    ) {
        for (section in TerminalKeys.panel) {
            Text(
                section.title,
                Modifier.padding(start = 6.dp, top = 8.dp, bottom = 2.dp),
                style = Type.tiny,
                color = colors.mutedForeground
            )
            for (row in section.keys.chunked(KEYS_IN_ROW)) KeyRow(row, onKey)
        }
    }
}

@Composable
private fun KeyRow(keys: List<TerminalKey>, onKey: (KeyAction) -> Unit) {
    Row(Modifier.fillMaxWidth()) {
        for (key in keys) KeyCap(key, false, onKey, Modifier.weight(1f), tall = key.hint != null)
        Filler(KEYS_IN_ROW - keys.size)
    }
}

/** Keeps the keys of a short row as wide as the others. */
@Composable
private fun RowScope.Filler(count: Int) {
    if (count > 0) Box(Modifier.weight(count.toFloat()))
}

@Composable
private fun KeyCap(
    key: TerminalKey,
    latched: Boolean,
    onKey: (KeyAction) -> Unit,
    modifier: Modifier = Modifier,
    tall: Boolean = false,
    /** Without a cap of its own until it is pressed or held. */
    flat: Boolean = false
) {
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    var down by remember { mutableStateOf(false) }
    val run by rememberUpdatedState {
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
        onKey(key.action)
    }
    val fill = when {
        latched -> colors.brand
        down -> colors.input
        flat -> Color.Transparent
        else -> colors.muted
    }
    val ink = if (latched) colors.brandForeground else colors.foreground
    // The target is larger than the cap, so that a thumb that lands between two keys still hits one.
    Box(
        modifier
            .height(if (tall) 60.dp else 48.dp)
            .clearAndSetSemantics {
                role = Role.Button
                contentDescription = key.name
                if (latched) stateDescription = "On"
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
                        val holding = if (!key.repeats) {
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
            .padding(horizontal = 2.dp, vertical = if (flat) 9.dp else 3.dp)
            .clip(RoundedCornerShape(if (flat) 5.dp else 8.dp))
            .background(fill)
            .padding(horizontal = if (flat) 6.dp else 2.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(key.label, style = Type.mono.copy(fontSize = 13.sp), color = ink, maxLines = 1, softWrap = false)
            if (tall) {
                Text(
                    key.hint.orEmpty(),
                    style = Type.tiny,
                    color = colors.mutedForeground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}
