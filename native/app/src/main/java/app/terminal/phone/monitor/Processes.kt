package app.terminal.phone.monitor

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.docker.CardRow
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import uniffi.terminal_core.MonitorProcess

internal enum class Sort { Cpu, Memory }

private val CPU_WIDTH = 64.dp
private val MEMORY_WIDTH = 76.dp

/** Those whose name or PID holds `query`, the biggest user of `sort` first. */
internal fun chosen(processes: List<MonitorProcess>, sort: Sort, query: String): List<MonitorProcess> = processes
    .filter { query.isBlank() || it.name.contains(query.trim(), ignoreCase = true) || it.pid.toString() == query.trim() }
    .sortedWith(
        when (sort) {
            Sort.Cpu -> compareByDescending<MonitorProcess> { it.cpu }.thenByDescending { it.memory }
            Sort.Memory -> compareByDescending<MonitorProcess> { it.memory }.thenByDescending { it.cpu }
        }.thenBy { it.pid }
    )

/** What runs on the server. A tap shows one, and offers to end it. */
@Composable
internal fun Processes(
    state: MonitorState.Ready,
    onEnd: (MonitorProcess, force: Boolean) -> Unit,
    onRetry: () -> Unit,
    startQuery: String = ""
) {
    var sort by rememberSaveable { mutableStateOf(Sort.Cpu) }
    var query by rememberSaveable { mutableStateOf(startQuery) }
    var open by remember { mutableStateOf<MonitorProcess?>(null) }
    val processes = remember(state.sample.processes, sort, query) { chosen(state.sample.processes, sort, query) }
    val list = rememberLazyListState()

    // Keeps the place, not the row: otherwise the list jumps to follow a process that changed rank.
    SideEffect {
        if (!list.isScrollInProgress) list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
    }

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        SearchBar(query, { query = it }, "Find a process")
        state.stale?.let { Box(Modifier.padding(top = 8.dp)) { Notice(it, warning = true, retry = onRetry) } }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            Text(
                "${processes.size} processes",
                Modifier.weight(1f).align(Alignment.CenterVertically),
                style = Type.tiny,
                color = colors.mutedForeground
            )
            Column(Modifier.width(CPU_WIDTH)) { SortHeader("CPU", sort == Sort.Cpu) { sort = Sort.Cpu } }
            Column(Modifier.width(MEMORY_WIDTH)) { SortHeader("Memory", sort == Sort.Memory) { sort = Sort.Memory } }
        }
        if (processes.isEmpty()) {
            Empty(if (query.isBlank()) "No processes" else "Nothing matches", if (query.isBlank()) null else "Try another name.")
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list) {
            itemsIndexed(processes, key = { _, process -> "${process.pid}-${process.started}" }) { index, process ->
                CardRow(first = index == 0, last = index == processes.lastIndex) { ProcessRow(process, sort) { open = process } }
            }
        }
    }

    open?.let { process ->
        // The values in the sheet keep moving; a process that has gone keeps its last ones.
        val now = state.sample.processes.find { it.pid == process.pid && it.started == process.started }
        ProcessSheet(
            now ?: process,
            parent = state.sample.processes.find { it.pid == process.parent }?.name,
            ended = now == null,
            onDismiss = { open = null },
            onEnd = onEnd
        )
    }
}

@Composable
private fun SortHeader(label: String, on: Boolean, onClick: () -> Unit) {
    Text(
        if (on) "$label ↓" else label,
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Sort by $label", onClick = onClick)
            .heightIn(min = 48.dp).padding(vertical = 14.dp),
        style = Type.label,
        color = if (on) colors.foreground else colors.mutedForeground,
        textAlign = TextAlign.End,
        maxLines = 1
    )
}

@Composable
private fun ProcessRow(process: MonitorProcess, sort: Sort, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 56.dp).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            Text(process.title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Text("PID ${process.pid}", style = Type.tiny, color = colors.mutedForeground)
        }
        Number(percentOne(process.cpu), sort == Sort.Cpu, Modifier.width(CPU_WIDTH))
        Number(formatBytes(process.memory.toDouble()), sort == Sort.Memory, Modifier.width(MEMORY_WIDTH))
    }
}

@Composable
private fun Number(text: String, strong: Boolean, modifier: Modifier) {
    Text(
        text,
        modifier,
        style = Type.mono,
        color = if (strong) colors.foreground else colors.mutedForeground,
        textAlign = TextAlign.End,
        maxLines = 1
    )
}
