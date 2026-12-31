package app.terminal.phone.files

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.TitleBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide

@Composable
internal fun FilesContent(
    state: BrowserState,
    onEvent: (FilesEvent) -> Unit,
    onLeave: () -> Unit = {},
    listState: LazyListState = rememberLazyListState(),
    now: Long = remember(state.listing) { System.currentTimeMillis() }
) {
    Screen("Files", scroll = false, header = false) {
        if (state.selected.isNotEmpty()) {
            SelectionBar(state, onEvent)
        } else {
            // While finding, Back ends that first, even at home.
            val back = { if (state.canGoUp || state.search != null) onEvent(FilesEvent.Back) else onLeave() }
            TitleBar("Files", back, state.server) {
                if (state.listing is Listing.Filled) {
                    IconAction(Lucide.Ellipsis, "View and go to", { onEvent(FilesEvent.Show(FileSheet.View)) })
                }
            }
        }
        if (state.folder.isNotEmpty()) Breadcrumb(state.folder, state.home, onEvent)
        Box(Modifier.weight(1f).fillMaxWidth()) { Folder(state, listState, now, onEvent) }
        state.busy?.let { BusyStrip(it) { onEvent(FilesEvent.CancelTransfer) } }
        when {
            state.selected.isNotEmpty() -> SelectionActions(state.selection, onEvent)
            state.picking != null -> PickingBar(state.picking, state.folder, onEvent)
            state.listing is Listing.Filled -> BrowseBar(state, onEvent)
            else -> Box(Modifier.navigationBarsPadding())
        }
    }
    state.sheet?.let { FilesSheet(it, state, onEvent) }
}

@Composable
private fun Folder(state: BrowserState, listState: LazyListState, now: Long, onEvent: (FilesEvent) -> Unit) {
    val search = state.search
    when (val listing = state.listing) {
        is Listing.Loading -> Column { Waiting(listing.what) }

        is Listing.Failed -> Padded { Notice(listing.message, retry = { onEvent(FilesEvent.Refresh) }) }

        is Listing.Filled -> if (search?.deep != null && search.deep != Search.Deep.None) {
            DeepResults(state, search.deep, now, onEvent)
        } else {
            FileList(state, listing, listState, now, onEvent) {
                if (state.shown.isEmpty()) {
                    val term = search?.query?.trim().orEmpty()
                    when {
                        term.isNotEmpty() -> Empty("Nothing here has “$term” in its name")
                        state.hiddenCount > 0 -> Empty("Nothing here but hidden files")
                        state.picking != null -> Empty("This folder is empty")
                        else -> Empty("This folder is empty", "The + below uploads from this phone or makes something new.")
                    }
                }
            }
        }
    }
}

@Composable
private fun DeepResults(state: BrowserState, deep: Search.Deep, now: Long, onEvent: (FilesEvent) -> Unit) {
    val term = state.search?.query?.trim().orEmpty()
    when (deep) {
        Search.Deep.Looking -> Column { Waiting("Looking in every folder under ${shownName(nameOf(state.folder))}…") }
        is Search.Deep.Failed -> Padded { Notice(deep.message, retry = { onEvent(FilesEvent.FindInside) }) }
        is Search.Deep.Found -> FoundList(state, deep.entries, term, now, onEvent)
        Search.Deep.None -> Unit
    }
}

/** What is being waited for, in words, over the shape of what is coming. */
@Composable
internal fun Waiting(what: String, rows: Int = 6) {
    Text(what, Modifier.padding(horizontal = 24.dp, vertical = 8.dp), style = Type.small, color = colors.mutedForeground)
    Skeleton(rows, Modifier.padding(horizontal = 24.dp))
}

@Composable
private fun Padded(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 8.dp), content = content)
}
