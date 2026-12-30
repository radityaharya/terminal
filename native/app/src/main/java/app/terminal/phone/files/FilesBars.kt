package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.TitleBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.CopyCheck
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.House
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.X

/** Back, the folder’s name over the server’s, and the view menu. */
@Composable
internal fun FolderBar(state: BrowserState, onBack: () -> Unit, onEvent: (FilesEvent) -> Unit) {
    val title = when (state.folder) {
        "" -> "Files"
        state.home -> "Home"
        else -> shownName(nameOf(state.folder))
    }
    TitleBar(title, onBack, state.server, large = true) {
        if (state.listing is Listing.Filled) {
            IconAction(Lucide.EllipsisVertical, "View and go to", { onEvent(FilesEvent.Show(FileSheet.View)) })
        }
    }
}

@Composable
internal fun SelectionBar(state: BrowserState, onEvent: (FilesEvent) -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(colors.muted).heightIn(min = 60.dp).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconAction(Lucide.X, "Stop selecting", { onEvent(FilesEvent.ClearSelection) })
        Text("${state.selected.size} selected", Modifier.weight(1f).padding(start = 4.dp), style = Type.headline, color = colors.foreground)
        IconAction(Lucide.CopyCheck, "Select all", { onEvent(FilesEvent.SelectAll) })
    }
}

/** Finding by name and adding, under the thumb. Nothing floats over the rows. */
@Composable
internal fun BrowseBar(state: BrowserState, onEvent: (FilesEvent) -> Unit) {
    val search = state.search
    BottomBar {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (search != null) {
                val focus = remember { FocusRequester() }
                LaunchedEffect(focus) { focus.requestFocus() }
                SearchBar(
                    search.query,
                    { onEvent(FilesEvent.Find(it)) },
                    "Find by name",
                    Modifier.weight(1f).focusRequester(focus),
                    onGo = { onEvent(FilesEvent.FindInside) }
                )
                // Words, as the field has an X of its own that only empties it.
                ActionButton("Done", { onEvent(FilesEvent.Find(null)) }, kind = ButtonKind.Outline)
            } else {
                FindButton(Modifier.weight(1f)) { onEvent(FilesEvent.Find("")) }
                if (state.busy == null) AddButton { onEvent(FilesEvent.Show(FileSheet.Add)) }
            }
        }
    }
}

/** Looks like the search field it opens. */
@Composable
private fun FindButton(modifier: Modifier, onClick: () -> Unit) {
    Row(
        modifier.height(52.dp).clip(RoundedCornerShape(16.dp)).background(colors.muted)
            .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Icon(Lucide.Search, null, Modifier.size(20.dp), tint = colors.mutedForeground)
        Text("Find by name", style = Type.body, color = colors.mutedForeground)
    }
}

@Composable
private fun AddButton(onClick: () -> Unit) {
    Box(
        Modifier.size(52.dp).clip(RoundedCornerShape(16.dp)).background(colors.brand).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(Lucide.Plus, "New or upload", Modifier.size(26.dp), tint = colors.brandForeground)
    }
}

/** The folders above this one, each a tap away. It stays scrolled to its end. */
@Composable
internal fun Breadcrumb(folder: String, home: String, onEvent: (FilesEvent) -> Unit) {
    val scroll = rememberScrollState()
    LaunchedEffect(folder) { snapshotFlow { scroll.maxValue }.collect { scroll.scrollTo(it) } }
    Column {
        Row(Modifier.fillMaxWidth().padding(start = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconAction(Lucide.House, "Home folder", { onEvent(FilesEvent.Go(home)) }, colors.mutedForeground)
            Row(Modifier.weight(1f).horizontalScroll(scroll).padding(end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                val crumbs = crumbsOf(folder)
                crumbs.forEachIndexed { index, (label, path) ->
                    val last = index == crumbs.lastIndex
                    if (index > 0) Icon(Lucide.ChevronRight, null, Modifier.size(14.dp), tint = colors.mutedForeground)
                    // The current folder is a path to type or paste over.
                    val tap = if (last) {
                        FilesEvent.Show(FileSheet.PathInput(PathPurpose.GoTo, folder))
                    } else {
                        FilesEvent.Go(path)
                    }
                    Box(
                        Modifier.heightIn(min = 48.dp).widthIn(min = 40.dp).clickable { onEvent(tap) },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            shownName(label),
                            Modifier.clip(RoundedCornerShape(8.dp)).then(if (last) Modifier.background(colors.muted) else Modifier)
                                .padding(horizontal = 9.dp, vertical = 5.dp).widthIn(max = 220.dp),
                            style = Type.mono,
                            color = if (last) colors.foreground else colors.mutedForeground,
                            maxLines = 1,
                            overflow = TextOverflow.MiddleEllipsis
                        )
                    }
                }
            }
        }
        HorizontalDivider(color = colors.border)
    }
}
