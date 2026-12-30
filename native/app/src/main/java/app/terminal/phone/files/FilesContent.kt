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
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Fab
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus

@Composable
internal fun FilesContent(
    state: BrowserState,
    onEvent: (FilesEvent) -> Unit,
    onLeave: () -> Unit = {},
    listState: LazyListState = rememberLazyListState(),
    now: Long = remember(state.listing) { System.currentTimeMillis() }
) {
    // A folder with nothing in it offers the same in its middle.
    val idle = state.selected.isEmpty() && state.picking == null && state.search == null &&
        (state.listing as? Listing.Filled)?.entries?.isNotEmpty() == true
    Screen(
        "Files",
        scroll = false,
        header = false,
        fab = if (idle && state.busy == null) {
            {
                Box(Modifier.navigationBarsPadding()) {
                    Fab(Lucide.Plus, "New or upload") { onEvent(FilesEvent.Show(FileSheet.Add)) }
                }
            }
        } else {
            null
        }
    ) {
        when {
            state.selected.isNotEmpty() -> SelectionBar(state, onEvent)
            state.search != null -> FindBar(state.search.query, onEvent)
            else -> FolderBar(state, onBack = { if (state.canGoUp) onEvent(FilesEvent.Back) else onLeave() }, onEvent)
        }
        if (state.search == null && state.folder.isNotEmpty()) Breadcrumb(state.folder, state.home, onEvent)
        Box(Modifier.weight(1f).fillMaxWidth()) { Folder(state, listState, now, onEvent) }
        Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
            state.busy?.let { BusyStrip(it) { onEvent(FilesEvent.CancelTransfer) } }
            when {
                state.selected.isNotEmpty() -> SelectionActions(state.selection, onEvent)
                state.picking != null -> PickingBar(state.picking, state.folder, onEvent)
            }
        }
    }
    state.sheet?.let { FilesSheet(it, state, onEvent) }
}

@Composable
private fun Folder(state: BrowserState, listState: LazyListState, now: Long, onEvent: (FilesEvent) -> Unit) {
    val search = state.search
    when (val listing = state.listing) {
        is Listing.Loading -> Padded { Waiting(listing.what) }

        is Listing.Failed -> Padded { Notice(listing.message, retry = { onEvent(FilesEvent.Refresh) }) }

        is Listing.Filled -> if (search?.deep != null && search.deep != Search.Deep.None) {
            DeepResults(state, search.deep, now, onEvent)
        } else {
            FileList(state, listing, listState, now, onEvent) {
                if (state.shown.isEmpty()) {
                    val term = search?.query?.trim().orEmpty()
                    when {
                        term.isNotEmpty() -> Empty("Nothing here has “$term” in its name")

                        state.hiddenCount > 0 -> Empty("Only hidden files here", action = {
                            ActionButton("Show them", { onEvent(FilesEvent.Hidden(true)) }, kind = ButtonKind.Outline)
                        })

                        state.picking != null -> Empty("This folder is empty")

                        else -> Empty("This folder is empty", "Upload from this phone, or make something new here.") {
                            ActionButton(
                                "Add to this folder",
                                { onEvent(FilesEvent.Show(FileSheet.Add)) },
                                Modifier.padding(top = 8.dp).fillMaxWidth(),
                                enabled = state.busy == null,
                                icon = Lucide.Plus
                            )
                        }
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
        Search.Deep.Looking -> Padded { Waiting("Looking in every folder under ${shownName(nameOf(state.folder))}…") }
        is Search.Deep.Failed -> Padded { Notice(deep.message, retry = { onEvent(FilesEvent.FindInside) }) }
        is Search.Deep.Found -> FoundList(state, deep.entries, term, now, onEvent)
        Search.Deep.None -> Unit
    }
}

/** What is being waited for, in words, over the shape of what is coming. */
@Composable
internal fun Waiting(what: String, rows: Int = 6) {
    Text(what, Modifier.padding(start = 4.dp, bottom = 12.dp), style = Type.small, color = colors.mutedForeground)
    Skeleton(rows)
}

@Composable
private fun Padded(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().padding(16.dp), content = content)
}
