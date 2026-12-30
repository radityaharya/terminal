package app.terminal.phone.docker

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowDown
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.ChevronUp
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.WrapText
import com.composables.icons.lucide.X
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
        } else if (!list.isScrollInProgress && !list.canScrollForward) {
            follow = true
        }
    }
    LaunchedEffect(end, follow, wrap) {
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

    Screen("Logs", onBack = calls.back, subtitle = name, scroll = false) {
        HorizontalDivider(color = colors.border)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val phase = state.phase
            when {
                state.lines.size > 0 -> Lines(state.lines, state.find, wrap, list, calls.copyLine)
                phase is LogPhase.Failed -> Box(Modifier.padding(16.dp)) { Notice(phase.why, retry = calls.retry) }
                phase == LogPhase.Ended -> Empty("Nothing in the log", "It ended without writing a line.")
                phase == LogPhase.Connecting -> Loading("Opening the log…")
                else -> Empty("Waiting for lines…")
            }
            if (!follow && state.lines.size > 0) {
                JumpToNewest(end - seen, Modifier.align(Alignment.BottomCenter).padding(12.dp)) {
                    follow = true
                    scope.launch { list.scrollToItem(state.lines.size) }
                }
            }
        }
        BottomBar {
            val find = state.find
            if (find != null) {
                FindBar(find, calls.find, calls.step)
            } else {
                Row(Modifier.fillMaxWidth()) {
                    Tool(Lucide.Search, "Find", onClick = { calls.find("") })
                    Tool(Lucide.WrapText, if (wrap) "Wrap: on" else "Wrap: off", on = wrap, onClick = { wrap = !wrap })
                    Tool(Lucide.Copy, "Copy all", onClick = calls.copy)
                }
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Lines(lines: LogLines, find: Find?, wrap: Boolean, list: LazyListState, onCopy: (String) -> Unit) {
    val style = Type.mono.copy(fontSize = 12.sp, lineHeight = 18.sp, textDirection = TextDirection.Ltr, color = colors.foreground)
    val across = rememberScrollState()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Every character of the mono font is as wide as the next, so the widest line is known unmeasured.
        val measurer = rememberTextMeasurer()
        val one = remember(measurer, style.fontSize) { measurer.measure("0".repeat(10), style).size.width / 10f }
        val needed = with(LocalDensity.current) { (one * (lines.widest + 1)).toDp() } + 24.dp
        val width = if (wrap) maxWidth else maxOf(maxWidth, needed)
        Box(if (wrap) Modifier else Modifier.horizontalScroll(across)) {
            LazyColumn(Modifier.width(width).fillMaxHeight(), state = list, contentPadding = PaddingValues(vertical = 8.dp)) {
                items(
                    count = lines.size,
                    key = { lines.dropped + it }
                ) { index ->
                    val text = lines[index]
                    val chosen = find?.current == lines.dropped + index
                    Line(
                        text,
                        find?.query.orEmpty(),
                        style,
                        wrap,
                        Modifier.fillMaxWidth()
                            .background(if (chosen) colors.warningSoft else colors.background)
                            .combinedClickable(onClick = {}, onLongClickLabel = "Copy the line", onLongClick = { onCopy(text) })
                            .padding(horizontal = 12.dp, vertical = 1.dp)
                    )
                }
                item(key = "end") { Box(Modifier.size(1.dp)) }
            }
        }
    }
}

@Composable
private fun Line(text: String, query: String, style: TextStyle, wrap: Boolean, modifier: Modifier) {
    val mark = SpanStyle(background = colors.warning, color = colors.background)
    val shown = if (query.isEmpty()) AnnotatedString(text) else marked(text, query, mark)
    Text(shown, modifier, style = style, softWrap = wrap)
}

private fun marked(text: String, query: String, mark: SpanStyle) = buildAnnotatedString {
    append(text)
    var at = text.indexOf(query, ignoreCase = true)
    while (at >= 0) {
        addStyle(mark, at, at + query.length)
        at = text.indexOf(query, at + query.length, ignoreCase = true)
    }
}

@Composable
private fun JumpToNewest(new: Long, modifier: Modifier, onClick: () -> Unit) {
    Row(
        modifier.clip(RoundedCornerShape(50)).background(colors.primary).combinedClickable(role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp).padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(Lucide.ArrowDown, null, Modifier.size(18.dp), tint = colors.primaryForeground)
        Text(
            if (new > 0) "Jump to newest · $new new" else "Jump to newest",
            style = Type.label,
            color = colors.primaryForeground
        )
    }
}

@Composable
private fun ColumnScope.FindBar(find: Find, onFind: (String?) -> Unit, onStep: (Int) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            when {
                find.query.isEmpty() -> "Type to find in this log"
                find.matches.isEmpty() -> "No matches"
                else -> "${find.position + 1} of ${find.matches.size}"
            },
            Modifier.weight(1f).padding(start = 4.dp),
            style = Type.label,
            color = colors.mutedForeground
        )
        IconAction(Lucide.ChevronUp, "Earlier match", { onStep(-1) })
        IconAction(Lucide.ChevronDown, "Later match", { onStep(1) })
        IconAction(Lucide.X, "Close find", { onFind(null) })
    }
    SearchBar(find.query, { onFind(it) }, "Find in log", onGo = { onStep(-1) })
}

@Composable
private fun RowScope.Tool(icon: ImageVector, label: String, onClick: () -> Unit, on: Boolean = false) {
    Column(
        Modifier.weight(1f).heightIn(min = 56.dp).clip(RoundedCornerShape(12.dp))
            .background(if (on) colors.muted else colors.panel)
            .combinedClickable(role = Role.Button, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = colors.foreground)
        Text(label, style = Type.tiny, color = colors.foreground)
    }
}
