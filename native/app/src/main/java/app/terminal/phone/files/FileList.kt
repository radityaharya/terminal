package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Dot
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.colors
import uniffi.terminal_core.FileEntry

/** The entries of a folder, pulled down to read again. `empty` is shown when there are none. */
@Composable
internal fun FileList(
    state: BrowserState,
    listing: Listing.Filled,
    listState: LazyListState,
    now: Long,
    onEvent: (FilesEvent) -> Unit,
    empty: @Composable () -> Unit
) {
    Refreshable(listing.refreshing, { onEvent(FilesEvent.Refresh) }) {
        LazyColumn(Modifier.fillMaxSize(), listState, PaddingValues(start = 8.dp, end = 8.dp, bottom = 8.dp)) {
            listing.problem?.let { problem ->
                item("problem") { Notice(problem, retry = { onEvent(FilesEvent.Refresh) }) }
            }
            items(state.shown, key = { it.path }) { entry -> EntryRow(entry, state, now, null, onEvent) }
            item("end") { empty() }
            if (state.hiddenCount > 0 && state.search == null) {
                item("hidden") { SectionTitle("${state.hiddenCount} hidden", "Show", onClick = { onEvent(FilesEvent.Hidden(true)) }) }
            }
            if (state.search != null && state.search.query.isNotBlank()) {
                item("inside") {
                    ListRow("Look in the folders too", onClick = { onEvent(FilesEvent.FindInside) })
                }
            }
        }
    }
}

@Composable
internal fun FoundList(state: BrowserState, found: List<FileEntry>, term: String, now: Long, onEvent: (FilesEvent) -> Unit) {
    if (found.isEmpty()) {
        Empty("Nothing named “$term” in here", "Folders inside this one were searched too.")
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 24.dp)) {
        item("count") {
            SectionTitle(if (found.size == 1) "1 match in here and below" else "${found.size} matches in here and below")
        }
        items(found, key = { it.path }) { entry ->
            val inside = parentPath(entry.path).removePrefix(state.folder).trim('/')
            EntryRow(entry, state, now, inside.ifEmpty { "In this folder" }, onEvent)
        }
    }
}

/** One entry, a folder with a slash after its name. A long press selects it, and while anything is selected a tap does too. */
@Composable
private fun EntryRow(entry: FileEntry, state: BrowserState, now: Long, where: String?, onEvent: (FilesEvent) -> Unit) {
    val marked = entry.path in state.selected
    val selecting = state.selected.isNotEmpty()
    // While picking where to put things, only folders lead anywhere.
    val dim = state.picking != null && !entry.folder
    val name = shownName(entry.name)
    ListRow(
        if (entry.folder) "$name/" else name,
        where?.let(::shownName),
        value = if (entry.folder) null else sizeText(entry.size.toLong()),
        since = shortAgo(entry.modified * 1000, now),
        modifier = Modifier.background(if (marked) colors.muted else colors.background, RoundedCornerShape(12.dp))
            .semantics { if (selecting) selected = marked }.alpha(if (dim) 0.45f else 1f),
        dot = if (selecting) Dot(if (marked) colors.foreground else colors.border, if (marked) "Selected" else "Not selected") else null,
        onLongClickLabel = "Select",
        onLongClick = { onEvent(FilesEvent.Toggle(entry)) }.takeIf { state.picking == null },
        onClick = { onEvent(if (selecting) FilesEvent.Toggle(entry) else FilesEvent.Open(entry)) }.takeUnless { dim }
    )
}
