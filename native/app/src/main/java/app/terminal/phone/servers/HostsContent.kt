package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.terminal.HostPort
import app.terminal.phone.terminal.OpenPorts
import app.terminal.phone.terminal.OpenTerminal
import app.terminal.phone.terminal.OpenTerminals
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.CornerDownLeft
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.UserRound
import com.composables.icons.lucide.Zap
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.emptyFlow

class HostsActions(
    val search: (String) -> Unit = {},
    val go: () -> Unit = {},
    val fold: (Section) -> Unit = {},
    val quickConnect: (Quick.Connect) -> Unit = {},
    val connect: (id: String) -> Unit = {},
    val tools: (id: String) -> Unit = {},
    /** Adds a host, with `address` filled in. */
    val add: (address: String) -> Unit = {},
    val sync: () -> Unit = {},
    val settings: () -> Unit = {},
    val terminal: (key: String) -> Unit = {},
    /** Connects a terminal that ended again and shows it. */
    val reconnect: (key: String) -> Unit = {},
    val close: (OpenTerminal) -> Unit = {},
    /** Opens a port in the phone's browser. */
    val browse: (HostPort) -> Unit = {},
    val stop: (HostPort) -> Unit = {}
)

@Composable
fun HostsContent(
    state: HostsState,
    query: String,
    actions: HostsActions = HostsActions(),
    toolActions: ToolActions = ToolActions(),
    listState: LazyListState = rememberLazyListState(),
    /** What is on the screen of an open terminal, by its key. */
    peek: (key: String) -> Flow<List<AnnotatedString>> = { emptyFlow() }
) {
    Column(Modifier.fillMaxSize().background(colors.background).statusBarsPadding()) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            if (query.isEmpty()) Everything(state, actions, listState, peek) else Found(state, query.trim(), actions)
        }
        HostPrompt(query, actions)
    }
    state.tools?.let { HostToolsSheet(it, toolActions) }
}

@Composable
private fun Everything(
    state: HostsState,
    actions: HostsActions,
    listState: LazyListState,
    peek: (key: String) -> Flow<List<AnnotatedString>>
) {
    // A terminal that was just opened is what the person comes back for.
    var known by rememberSaveable { mutableIntStateOf(state.terminals.size) }
    LaunchedEffect(state.terminals.size) {
        if (state.terminals.size > known) listState.scrollToItem(0)
        known = state.terminals.size
    }
    LazyColumn(Modifier.fillMaxSize(), listState, PaddingValues(bottom = 16.dp)) {
        // Always there: a list keeps the place of its first item, so one that came before it would be out of sight.
        item("top") { Spacer(Modifier.height(4.dp)) }
        if (state.terminals.isNotEmpty()) {
            item("terminals") {
                OpenTerminals(state.terminals, peek, actions.terminal, actions.reconnect, { actions.tools(it.serverId) }, actions.close)
            }
        }
        if (state.ports.isNotEmpty()) item("ports") { OpenPorts(state.ports, actions.browse, actions.stop) }
        when (val list = state.list) {
            is HostList.Sections -> sections(list.sections, actions)
            else -> item("none") { NoHosts(actions) }
        }
    }
}

private fun LazyListScope.sections(sections: List<Section>, actions: HostsActions) {
    for (section in sections) {
        item("title:${section.key}", contentType = "title") { Heading(section, actions.fold) }
        items(section.hosts, key = { "${section.key}/${it.id}" }, contentType = { "host" }) { host ->
            HostRow(host, { actions.connect(host.id) }, onTools = { actions.tools(host.id) })
        }
    }
}

/** What matches, from the prompt up: the best match is the one closest to the thumb. */
@Composable
private fun Found(state: HostsState, query: String, actions: HostsActions) {
    LazyColumn(Modifier.fillMaxSize(), reverseLayout = true) {
        state.quick?.let { quick -> item("quick") { QuickRow(quick, actions.quickConnect) } }
        when (val list = state.list) {
            is HostList.Sections -> itemsIndexed(list.sections.flatMap { it.hosts }, key = { _, host -> host.id }) { index, host ->
                HostRow(
                    host,
                    { actions.connect(host.id) },
                    onTools = { actions.tools(host.id) },
                    chosen = index == 0 && state.quick !is Quick.Connect,
                    query = query
                )
            }

            is HostList.NoMatch -> if (state.quick == null) item("nothing") { NoMatch(list.query, actions.add) }

            HostList.NoHosts -> Unit
        }
    }
}

/** The name of a group, which folds its hosts away when it can. */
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
        Modifier.fillMaxWidth().then(press).heightIn(min = 48.dp).padding(start = 24.dp, end = 24.dp, top = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(
            section.title ?: "Hosts",
            Modifier.weight(1f),
            style = Type.label,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        // Only what is out of sight needs a number and a way back.
        if (folded == true) {
            Text(if (section.count == 1) "1 host" else "${section.count} hosts", style = Type.small, color = colors.mutedForeground)
        }
    }
}

/** What the typed address can do. */
@Composable
private fun QuickRow(quick: Quick, onConnect: (Quick.Connect) -> Unit) {
    val connect = quick as? Quick.Connect
    val detail = if (connect == null) {
        "Add a user, like root@example.com"
    } else {
        val port = connect.target.port?.takeIf { it != 22 }?.let { " · port $it" }.orEmpty()
        (connect.savedAs?.let { "Saved as $it" } ?: "New, and saved to your hosts") + port
    }
    Row(
        Modifier.padding(horizontal = 12.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.muted)
            .then(if (connect == null) Modifier else Modifier.clickable { onConnect(connect) })
            .heightIn(min = 68.dp).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        if (connect == null) {
            Icon(Lucide.UserRound, null, Modifier.size(20.dp), tint = colors.mutedForeground)
        } else {
            Icon(Lucide.Zap, null, Modifier.size(20.dp), tint = colors.foreground)
        }
        Column(Modifier.weight(1f)) {
            if (connect != null) {
                Text(
                    "Connect to ${connect.target.user}@${connect.target.host}",
                    style = Type.strong,
                    color = colors.foreground,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Text(detail, style = Type.small, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (connect != null) Icon(Lucide.CornerDownLeft, null, Modifier.size(20.dp), tint = colors.mutedForeground)
    }
}

@Composable
private fun NoHosts(actions: HostsActions) {
    Column(Modifier.padding(start = 24.dp, end = 24.dp, top = 160.dp)) {
        Text("No hosts yet", style = Type.title, color = colors.foreground)
        Text(
            "Add your first one, or bring them from your computer with sync.",
            Modifier.padding(top = 4.dp, bottom = 24.dp),
            style = Type.body,
            color = colors.mutedForeground
        )
        ActionButton("Add a host", { actions.add("") }, Modifier.fillMaxWidth())
        ActionButton("Set up sync", actions.sync, Modifier.padding(top = 8.dp).fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun NoMatch(query: String, onAdd: (String) -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            "No host matches “${query.take(60)}”",
            Modifier.weight(1f),
            style = Type.small,
            color = colors.mutedForeground,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        ActionButton("Add it", { onAdd(query) }, kind = ButtonKind.Outline)
    }
}
