package app.terminal.phone.terminal

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus

data class TerminalTab(val key: String, val title: String, val status: Status)

/** The open terminals, one tap apart. */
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
    Row(Modifier.fillMaxWidth().background(colors.panel).height(52.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(Lucide.ArrowLeft, "Back", onBack)
        LazyRow(Modifier.weight(1f), list, verticalAlignment = Alignment.CenterVertically) {
            items(tabs, { it.key }) { tab -> Tab(tab, tab.key == current, alone = tabs.size == 1) { onPick(tab.key) } }
        }
        IconAction(Lucide.Plus, "New terminal", onNew)
        IconAction(Lucide.EllipsisVertical, "Menu", onMenu)
    }
}

@Composable
private fun Tab(tab: TerminalTab, selected: Boolean, alone: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .height(52.dp)
            .selectable(selected, role = Role.Tab, onClick = onClick)
            .padding(horizontal = 3.dp, vertical = 8.dp)
            .clip(RoundedCornerShape(10.dp))
            // One tab alone is a title.
            .background(if (selected && !alone) colors.muted else colors.panel)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(
            tab.title,
            Modifier.widthIn(max = if (alone) 220.dp else 130.dp),
            style = Type.strong,
            color = if (selected) colors.foreground else colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (tab.status == Status.Over) Text(tab.status.label, style = Type.tiny, color = colors.destructive)
    }
}
