package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.CopyCheck
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.House
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.X

/** Back, the folder’s name over the server’s, and the two things reached for most. */
@Composable
internal fun FolderBar(state: BrowserState, onBack: () -> Unit, onEvent: (FilesEvent) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(Lucide.ArrowLeft, "Back", onBack)
        Column(Modifier.weight(1f).padding(start = 4.dp)) {
            val title = when (state.folder) {
                "" -> "Files"
                state.home -> "Home"
                else -> shownName(nameOf(state.folder))
            }
            Text(title, style = Type.headline, color = colors.foreground, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            Text(state.server, style = Type.tiny, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (state.listing is Listing.Filled) {
            IconAction(Lucide.Search, "Find by name", { onEvent(FilesEvent.Find("")) })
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

@Composable
internal fun FindBar(query: String, onEvent: (FilesEvent) -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(focus) { focus.requestFocus() }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 4.dp, end = 16.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        IconAction(Lucide.ArrowLeft, "Stop finding", { onEvent(FilesEvent.Find(null)) })
        SearchBar(
            query,
            { onEvent(FilesEvent.Find(it)) },
            "Find by name",
            Modifier.focusRequester(focus),
            onGo = { onEvent(FilesEvent.FindInside) }
        )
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
