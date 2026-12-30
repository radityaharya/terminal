package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowDownUp
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Lucide
import uniffi.terminal_core.FileEntry

/** The entries of a folder, pulled down to read again. `empty` is shown under the summary when there are none. */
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
        // Room under the last row for the button that floats over it.
        LazyColumn(Modifier.fillMaxSize(), listState, PaddingValues(bottom = 96.dp)) {
            listing.problem?.let { problem ->
                item("problem") {
                    Box(Modifier.padding(16.dp, 8.dp)) { Notice(problem, retry = { onEvent(FilesEvent.Refresh) }) }
                }
            }
            if (listing.entries.isNotEmpty()) item("summary") { Summary(state, onEvent) }
            items(state.shown, key = { it.path }) { entry -> EntryRow(entry, state, now, null, onEvent) }
            item("end") { empty() }
            if (state.search != null && state.search.query.isNotBlank()) item("inside") { LookInside(onEvent) }
        }
    }
}

@Composable
internal fun FoundList(state: BrowserState, found: List<FileEntry>, term: String, now: Long, onEvent: (FilesEvent) -> Unit) {
    if (found.isEmpty()) {
        Empty("Nothing named “$term” in here", "Folders inside this one were searched too.")
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item("count") {
            val count = if (found.size == 1) "1 match" else "${found.size} matches"
            Text(
                "$count in this folder and below",
                Modifier.padding(16.dp, 12.dp),
                style = Type.small,
                color = colors.mutedForeground
            )
        }
        items(found, key = { it.path }) { entry ->
            val inside = parentPath(entry.path).removePrefix(state.folder).trim('/')
            EntryRow(entry, state, now, inside.ifEmpty { "In this folder" }, onEvent)
        }
    }
}

@Composable
private fun LookInside(onEvent: (FilesEvent) -> Unit) {
    Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
        ActionButton("Look inside folders too", { onEvent(FilesEvent.FindInside) }, kind = ButtonKind.Outline)
    }
}

/** How much is here, how much is hidden, and the order, which is one tap from changing. */
@Composable
private fun Summary(state: BrowserState, onEvent: (FilesEvent) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        val folders = state.shown.count { it.folder }
        val files = state.shown.size - folders
        val parts = listOfNotNull(
            if (folders > 0) plural(folders, "folder") else null,
            if (files > 0) plural(files, "file") else null,
            if (state.hiddenCount > 0 && state.search == null) "${state.hiddenCount} hidden" else null
        )
        Text(parts.joinToString(" · "), Modifier.weight(1f), style = Type.small, color = colors.mutedForeground)
        Row(
            Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) { onEvent(FilesEvent.Show(FileSheet.View)) }
                .heightIn(min = 48.dp).padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Icon(Lucide.ArrowDownUp, null, Modifier.size(14.dp), tint = colors.foreground)
            Text(state.sort.label, style = Type.label, color = colors.foreground)
        }
    }
}

internal fun plural(count: Int, thing: String) = if (count == 1) "1 $thing" else "$count ${thing}s"

/** One entry. A long press selects it, and while anything is selected a tap does too. */
@Composable
private fun EntryRow(entry: FileEntry, state: BrowserState, now: Long, where: String?, onEvent: (FilesEvent) -> Unit) {
    val marked = entry.path in state.selected
    val selecting = state.selected.isNotEmpty()
    // While picking where to put things, only folders lead anywhere.
    val dim = state.picking != null && !entry.folder
    val press = Modifier.combinedClickable(
        enabled = !dim,
        onClick = { onEvent(if (selecting) FilesEvent.Toggle(entry) else FilesEvent.Open(entry)) },
        onLongClick = { if (state.picking == null) onEvent(FilesEvent.Toggle(entry)) }
    )
    Row(
        Modifier.fillMaxWidth().background(if (marked) colors.muted else colors.background)
            .semantics { if (selecting) selected = marked }
            .then(press).alpha(if (dim) 0.45f else 1f).heightIn(min = 64.dp).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Box(
            Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(
                when {
                    marked -> colors.primary
                    entry.folder -> colors.muted
                    else -> colors.background
                }
            ),
            contentAlignment = Alignment.Center
        ) {
            Icon(
                if (marked) Lucide.Check else iconOf(entry),
                null,
                Modifier.size(22.dp),
                tint = when {
                    marked -> colors.primaryForeground
                    entry.folder -> colors.foreground
                    else -> colors.mutedForeground
                }
            )
        }
        Column(Modifier.weight(1f).padding(vertical = 10.dp)) {
            Text(
                shownName(entry.name),
                style = Type.strong,
                color = colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.MiddleEllipsis
            )
            val detail = listOfNotNull(
                if (entry.folder) null else sizeText(entry.size.toLong()),
                agoText(entry.modified * 1000, now),
                where?.let(::shownName)
            ).joinToString(" · ")
            Text(detail, style = Type.small, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (!selecting && state.picking == null) {
            IconAction(
                Lucide.EllipsisVertical,
                "Actions for ${entry.name}",
                { onEvent(FilesEvent.Show(FileSheet.Actions(entry))) },
                colors.mutedForeground
            )
        }
    }
}
