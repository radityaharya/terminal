package app.terminal.phone.servers

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Chips
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.ScrollingFab
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.slice
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.Zap

class HostsActions(
    val search: (String) -> Unit = {},
    val go: () -> Unit = {},
    val filter: (String) -> Unit = {},
    val fold: (Section) -> Unit = {},
    val quickConnect: (Quick.Connect) -> Unit = {},
    val connect: (id: String) -> Unit = {},
    val tools: (id: String) -> Unit = {},
    /** Adds a host, with `address` filled in. */
    val add: (address: String) -> Unit = {},
    val sync: () -> Unit = {}
)

@Composable
fun HostsContent(
    state: HostsState,
    query: String,
    actions: HostsActions = HostsActions(),
    toolActions: ToolActions = ToolActions(),
    listState: LazyListState = rememberLazyListState()
) {
    // Without hosts there is a larger button for it already.
    val add: @Composable () -> Unit = { ScrollingFab(Lucide.Plus, "Add a host", listState) { actions.add("") } }
    Screen("Hosts", scroll = false, fab = add.takeIf { state.list != HostList.NoHosts }) {
        SearchBar(
            query,
            actions.search,
            "Search or user@host",
            Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp),
            onGo = actions.go
        )
        LazyColumn(Modifier.fillMaxSize(), listState, PaddingValues(start = 16.dp, end = 16.dp, bottom = 96.dp)) {
            if (query.isEmpty() && state.chips.isNotEmpty()) {
                item("chips") { Chips(state.chips, state.group, actions.filter) }
            }
            state.quick?.let { quick -> item("quick") { QuickRow(quick, actions.quickConnect) } }
            when (val list = state.list) {
                HostList.NoHosts -> if (state.quick == null) item("none") { NoHosts(actions) }
                is HostList.NoMatch -> if (state.quick == null) item("nothing") { NoMatch(list.query, actions.add) }
                is HostList.Sections -> sections(list.sections, query.isNotEmpty(), actions)
            }
        }
    }
    state.tools?.let { HostToolsSheet(it, toolActions) }
}

private fun LazyListScope.sections(sections: List<Section>, searching: Boolean, actions: HostsActions) {
    for (section in sections) {
        if (section.title != null) {
            item("title:${section.key}", contentType = "title") { Heading(section, actions.fold) }
        }
        itemsIndexed(section.hosts, key = { _, host -> "${section.key}/${host.id}" }, contentType = { _, _ -> "host" }) { index, host ->
            HostRow(
                host,
                first = index == 0,
                last = index == section.hosts.lastIndex,
                onClick = { actions.connect(host.id) },
                onTools = { actions.tools(host.id) },
                showGroup = searching || section.key == "recent"
            )
        }
    }
}

/** A heading with how many it is over, which folds its hosts away when it can. */
@Composable
private fun Heading(section: Section, onFold: (Section) -> Unit) {
    val folded = section.collapsed
    val press = if (folded == null) {
        Modifier
    } else {
        Modifier.clickable(role = Role.Button) { onFold(section) }
            .semantics { stateDescription = if (folded) "Folded" else "Open" }
    }
    Row(
        Modifier.fillMaxWidth().then(press).heightIn(min = 48.dp).padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                section.title.orEmpty(),
                Modifier.weight(1f, fill = false),
                style = Type.label,
                color = colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text(section.count.toString(), style = Type.label, color = colors.mutedForeground)
        }
        if (folded != null) {
            Icon(if (folded) Lucide.ChevronRight else Lucide.ChevronDown, null, Modifier.size(18.dp), tint = colors.mutedForeground)
        }
    }
}

/** What the typed address can do. */
@Composable
private fun QuickRow(quick: Quick, onConnect: (Quick.Connect) -> Unit) {
    val (title, detail) = when (quick) {
        is Quick.Connect -> {
            val target = quick.target
            val port = target.port?.takeIf { it != 22 }?.let { " · port $it" }.orEmpty()
            val saved = quick.savedAs?.let { "Saved as $it" } ?: "Saves it to your hosts"
            "Connect to ${target.user}@${target.host}" to saved + port
        }

        Quick.NeedsUser -> "Add a user to connect" to "Like root@example.com"
    }
    val connect = quick as? Quick.Connect
    Row(
        Modifier.padding(top = 4.dp, bottom = 8.dp).fillMaxWidth().slice(first = true, last = true)
            .then(if (connect == null) Modifier else Modifier.clickable { onConnect(connect) })
            .heightIn(min = 68.dp)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Icon(Lucide.Zap, null, Modifier.size(20.dp), tint = if (connect == null) colors.mutedForeground else colors.foreground)
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.strong, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(detail, style = Type.small, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun NoHosts(actions: HostsActions) {
    Column(Modifier.padding(top = 48.dp)) {
        Empty("No hosts yet", "Add one, or bring them from your computer with sync.") {
            Column(Modifier.padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                ActionButton("Add a host", { actions.add("") }, Modifier.fillMaxWidth(), icon = Lucide.Plus)
                ActionButton("Set up sync", actions.sync, Modifier.fillMaxWidth(), ButtonKind.Secondary, icon = Lucide.RefreshCw)
            }
        }
    }
}

@Composable
private fun NoMatch(query: String, onAdd: (String) -> Unit) {
    Empty("Nothing found", "No host matches “${query.take(60)}”.") {
        ActionButton("Add it as a host", { onAdd(query) }, Modifier.padding(top = 8.dp), ButtonKind.Secondary, icon = Lucide.Plus)
    }
}
