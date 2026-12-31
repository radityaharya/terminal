package app.terminal.phone.files

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.TextAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.fadingEdges
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.X

/** How many are selected, in place of the title, while anything is. */
@Composable
internal fun SelectionBar(state: BrowserState, onEvent: (FilesEvent) -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(start = 8.dp, end = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(Lucide.X, "Stop selecting", { onEvent(FilesEvent.ClearSelection) })
        Text("${state.selected.size} selected", Modifier.weight(1f), style = Type.heading, color = colors.foreground)
        TextAction("Select all") { onEvent(FilesEvent.SelectAll) }
    }
}

/** Finding by name and adding, under the thumb. */
@Composable
internal fun BrowseBar(state: BrowserState, onEvent: (FilesEvent) -> Unit) {
    BottomBar {
        SearchBar(
            state.search?.query.orEmpty(),
            { onEvent(FilesEvent.Find(it.ifEmpty { null })) },
            "find in ${if (state.folder == state.home) "home" else shownName(nameOf(state.folder))}",
            onGo = { if (state.search != null) onEvent(FilesEvent.FindInside) }
        ) {
            if (state.busy == null) IconAction(Lucide.Plus, "New or upload", { onEvent(FilesEvent.Show(FileSheet.Add)) })
        }
    }
}

/** The path of the folder, each part a tap away. It stays scrolled to its end. */
@Composable
internal fun Breadcrumb(folder: String, home: String, onEvent: (FilesEvent) -> Unit) {
    val scroll = rememberScrollState()
    LaunchedEffect(folder) { snapshotFlow { scroll.maxValue }.collect { scroll.scrollTo(it) } }
    // A path reads from left to right in every language.
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Row(Modifier.fillMaxWidth().fadingEdges(scroll).horizontalScroll(scroll).padding(horizontal = 18.dp)) {
            val crumbs = crumbsOf(folder, home)
            crumbs.forEachIndexed { index, (label, path) ->
                val last = index == crumbs.lastIndex
                // The current folder is a path to type or paste over.
                val tap = if (last) {
                    FilesEvent.Show(FileSheet.PathInput(PathPurpose.GoTo, folder))
                } else {
                    FilesEvent.Go(path)
                }
                if (index > 0 && crumbs[index - 1].first != "/") Crumb("/", Modifier)
                Crumb(
                    shownName(label),
                    Modifier.clickable(onClickLabel = if (last) "Type a path" else "Open", role = Role.Button) { onEvent(tap) }
                        .widthIn(min = 28.dp).padding(horizontal = 6.dp),
                    if (last) colors.foreground else colors.mutedForeground
                )
            }
        }
    }
}

@Composable
private fun Crumb(text: String, modifier: Modifier, color: Color = colors.mutedForeground) {
    Box(modifier.heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
        Text(text, Modifier.widthIn(max = 220.dp), style = Type.label, color = color, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
    }
}
