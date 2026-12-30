package app.terminal.phone.docker

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowDown
import com.composables.icons.lucide.ArrowDownToLine
import com.composables.icons.lucide.Clock
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.WrapText
import kotlinx.coroutines.launch

internal class LogCalls(
    val back: () -> Unit,
    val find: (String?) -> Unit,
    val step: (Int) -> Unit,
    val copy: () -> Unit,
    val copyLine: (String) -> Unit,
    val retry: () -> Unit
)

/** A log that follows its end until scrolled up. */
@Composable
internal fun LogsContent(name: String, state: LogsState, calls: LogCalls, startPaused: Boolean = false) {
    var wrap by rememberSaveable { mutableStateOf(true) }
    var fullTime by rememberSaveable { mutableStateOf(false) }
    var follow by remember { mutableStateOf(!startPaused) }
    // The line the reading stopped at, to count what has come since.
    var seen by remember { mutableLongStateOf(state.lines.dropped + state.lines.size) }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val end = state.lines.dropped + state.lines.size

    val dragged by list.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged, list.isScrollInProgress) {
        if (dragged) {
            follow = false
        } else if (!list.isScrollInProgress && list.layoutInfo.totalItemsCount > 0 && !list.canScrollForward) {
            follow = true
        }
    }
    LaunchedEffect(end, follow, wrap, fullTime) {
        if (follow) {
            seen = end
            if (state.lines.size > 0) list.scrollToItem(state.lines.size)
        }
    }
    val current = state.find?.current
    LaunchedEffect(current) {
        if (current != null) {
            follow = false
            list.scrollToItem((current - state.lines.dropped).toInt().coerceAtLeast(0), -list.layoutInfo.viewportSize.height / 3)
        }
    }
    val paused = !follow && state.lines.size > 0
    val jump = {
        follow = true
        scope.launch { list.scrollToItem(state.lines.size) }
        Unit
    }

    // Back closes the search before it leaves the log.
    BackHandler(enabled = state.find != null) { calls.find(null) }
    Screen("Logs", onBack = calls.back, subtitle = name, scroll = false) {
        HorizontalDivider(color = colors.border)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val phase = state.phase
            when {
                state.lines.size > 0 -> LogLinesView(state.lines, LogLook(state.find, wrap, fullTime), list, calls.copyLine)
                phase is LogPhase.Failed -> Box(Modifier.padding(16.dp)) { Notice(phase.why, retry = calls.retry) }
                phase == LogPhase.Ended -> Empty("Nothing in the log", "It ended without writing a line.")
                phase == LogPhase.Connecting -> Loading("Opening the log…")
                else -> Empty("Waiting for lines…")
            }
        }
        BottomBar {
            val find = state.find
            if (find != null) {
                FindBar(
                    find.query,
                    findStatus(find.query, find.position, find.matches.size, "log"),
                    "Find in log",
                    onQuery = calls.find,
                    onStep = calls.step,
                    onClose = { calls.find(null) },
                    enter = -1
                ) {
                    if (paused) IconAction(Lucide.ArrowDownToLine, "Jump to newest", jump)
                }
            } else {
                // Under the lines and not over them, so that it never hides one.
                if (paused) {
                    val new = end - seen
                    ActionButton(
                        if (new > 0) "Jump to newest · $new new" else "Jump to newest",
                        jump,
                        Modifier.fillMaxWidth(),
                        icon = Lucide.ArrowDown
                    )
                }
                Row(Modifier.fillMaxWidth()) {
                    Tool(Lucide.Search, "Find") { calls.find("") }
                    Tool(Lucide.WrapText, if (wrap) "Wrap: on" else "Wrap: off", on = wrap) { wrap = !wrap }
                    Tool(Lucide.Clock, if (fullTime) "Full time: on" else "Full time: off", on = fullTime) { fullTime = !fullTime }
                    Tool(Lucide.Copy, "Copy all", onClick = calls.copy)
                }
            }
        }
    }
}
