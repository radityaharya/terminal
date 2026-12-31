package app.terminal.phone.terminal

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.servers.HostBadge
import app.terminal.phone.servers.Mark
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ChevronLeft
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus

data class TerminalTab(val key: String, val title: String, val status: Status, val mark: Mark)

/**
 * The open terminals, one tap apart. Only the shown one has its name: the others are down to
 * their badges, so that all of them stay in sight.
 */
@Composable
fun TerminalTabs(
    tabs: List<TerminalTab>,
    current: String,
    onBack: () -> Unit,
    onPick: (String) -> Unit,
    onNew: () -> Unit,
    onMenu: () -> Unit
) {
    val list = rememberLazyListState()
    LaunchedEffect(current, tabs.size) {
        val index = tabs.indexOfFirst { it.key == current }
        if (index >= 0) list.animateScrollToItem(index)
    }
    Row(Modifier.fillMaxWidth().height(52.dp).padding(start = 8.dp, end = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(Lucide.ChevronLeft, "Back", onBack)
        LazyRow(Modifier.weight(1f), list, verticalAlignment = Alignment.CenterVertically) {
            items(tabs, { it.key }) { tab -> Tab(tab, tab.key == current) { onPick(tab.key) } }
        }
        IconAction(Lucide.Plus, "New terminal", onNew)
        IconAction(Lucide.Ellipsis, "Menu", onMenu)
    }
}

@Composable
private fun Tab(tab: TerminalTab, selected: Boolean, onClick: () -> Unit) {
    val over = tab.status == Status.Over
    Box(
        Modifier.height(48.dp).widthIn(min = 40.dp).selectable(selected, role = Role.Tab, onClick = onClick)
            .semantics { contentDescription = if (over) "${tab.title}, ended" else tab.title }.animateContentSize(),
        contentAlignment = Alignment.Center
    ) {
        Row(Modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            HostBadge(tab.mark, here = selected, faded = over)
            if (selected) {
                Text(
                    tab.title,
                    Modifier.padding(start = 12.dp, end = 4.dp).widthIn(max = 180.dp).clearAndSetSemantics {},
                    style = Type.heading,
                    color = colors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}
