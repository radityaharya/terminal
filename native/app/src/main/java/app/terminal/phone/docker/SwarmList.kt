package app.terminal.phone.docker

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.CardRow
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.listPadding
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerNode
import uniffi.terminal_core.DockerService
import uniffi.terminal_core.DockerSwarm
import uniffi.terminal_core.DockerSwarmState

@Composable
internal fun SwarmTab(
    server: Saved,
    tab: String,
    onTab: (String) -> Unit,
    onBack: () -> Unit,
    onCopy: (String) -> Unit,
    onService: (id: String, name: String) -> Unit
) {
    val model = graphViewModel("swarm-${server.id}") { SwarmViewModel { it.connections.get(server) } }
    val state by model.state.collectAsStateWithLifecycle()
    val changing by model.changes.state.collectAsStateWithLifecycle()
    LaunchedEffect(model) { model.load() }
    DockerHome(server.title, tab, onTab, onBack, refreshing = false, onRefresh = model::load) {
        SwarmList(
            state,
            changing,
            onService = { onService(it.id, it.name) },
            onChange = model.changes::ask,
            onRetry = { if (it == null) model.load() else model.changes.run(it) },
            onCopy = onCopy
        )
    }
    changing.asking?.let { change ->
        ConfirmChange(change, model.changes)
    }
}

/** The swarm this server is in: its nodes, services, stacks, secrets and configs. */
@Composable
internal fun SwarmList(
    state: Swarm,
    changing: Changing,
    onService: (DockerService) -> Unit,
    onChange: (Change) -> Unit,
    onRetry: (Change?) -> Unit,
    onCopy: (String) -> Unit
) {
    var node by remember { mutableStateOf<DockerNode?>(null) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = listPadding()) {
        changing.failed?.let { (change, why) ->
            item(key = "change-failed") {
                Column(Modifier.padding(bottom = 12.dp)) {
                    Notice(change.failure(why), retry = { onRetry(change) })
                }
            }
        }
        when (state) {
            Swarm.Loading -> item(key = "loading") { Skeleton(6) }

            is Swarm.Failed -> item(key = "failed") { ProblemCard(state.problem, onCopy) { onRetry(null) } }

            is Swarm.Ready -> {
                state.stale?.let { problem ->
                    item(key = "stale") { Notice(problem.sentence, warning = true, retry = { onRetry(null) }) }
                }
                when (state.swarm.state) {
                    DockerSwarmState.NONE -> item(key = "none") {
                        Empty("Not in a swarm", "This server isn’t part of one, so there are no nodes or services.")
                    }

                    DockerSwarmState.LOCKED -> item(key = "locked") {
                        Notice("This swarm is locked. Unlock it on a manager, then try again.", retry = { onRetry(null) })
                    }

                    DockerSwarmState.BROKEN -> item(key = "broken") {
                        Notice(state.swarm.error ?: "The swarm is broken.", retry = { onRetry(null) })
                    }

                    DockerSwarmState.WORKER -> item(key = "worker") { Worker(state.swarm) }

                    DockerSwarmState.MANAGER -> manager(state, changing, { node = it }, onService, onChange)
                }
            }
        }
    }
    node?.let { NodeSheet(it, { node = null }, onChange) }
}

@Composable
private fun Worker(swarm: DockerSwarm) {
    Card("This server is a worker") {
        Text("Only a manager can show the swarm.", style = Type.small, color = colors.mutedForeground)
        if (swarm.managers.isNotEmpty()) {
            Text("Managers: ${swarm.managers.joinToString()}", style = Type.small, color = colors.mutedForeground)
        }
    }
}

/** A titled card of rows that stays lazy however long it is. */
private fun <T> LazyListScope.section(title: String, items: List<T>, key: (T) -> String, none: String, row: @Composable (T) -> Unit) {
    item(key = "title-$title") {
        Text(title, Modifier.padding(start = 4.dp, top = 16.dp, bottom = 8.dp), style = Type.label, color = colors.mutedForeground)
    }
    if (items.isEmpty()) {
        item(key = "none-$title") {
            CardRow(first = true, last = true) {
                Text(none, Modifier.fillMaxWidth().padding(16.dp), style = Type.small, color = colors.mutedForeground)
            }
        }
    }
    items.forEachIndexed { index, item ->
        item(key = "$title-${key(item)}") { CardRow(first = index == 0, last = index == items.lastIndex) { row(item) } }
    }
}

private fun LazyListScope.manager(
    state: Swarm.Ready,
    changing: Changing,
    onNode: (DockerNode) -> Unit,
    onService: (DockerService) -> Unit,
    onChange: (Change) -> Unit
) {
    val swarm = state.swarm
    section("Nodes", swarm.nodes, { it.id }, "No nodes") { node ->
        ListRow(title = node.name, subtitle = nodeLine(node), divider = false, onClick = { onNode(node) }, trailing = {
            val working = changing.busy[node.id]
            if (working != null) {
                Working(working)
            } else {
                Badge(node.state.replaceFirstChar(Char::uppercase), if (node.state == "ready") Tone.Good else Tone.Bad)
            }
        })
    }
    section("Services", swarm.services, { it.id }, "No services") { service ->
        ListRow(
            title = service.name,
            subtitle = listOfNotNull(shortImage(service.image), service.stack).joinToString(" · "),
            divider = false,
            onClick = { onService(service) },
            trailing = {
                Badge("${service.running} of ${service.wanted}", if (service.running >= service.wanted) Tone.Good else Tone.Warning)
            }
        )
    }
    section("Stacks", swarm.stacks, { it.name }, "No stacks") { stack ->
        ListRow(
            title = stack.name,
            subtitle = if (stack.services == 1u) "1 service" else "${stack.services} services",
            divider = false,
            trailing = {
                val working = changing.busy[stack.name]
                if (working != null) {
                    Working(working)
                } else {
                    ActionButton("Remove", { onChange(removeStackChange(stack)) }, kind = ButtonKind.Outline)
                }
            }
        )
    }
    for ((title, stored, kind) in listOf(
        Triple("Secrets", state.secrets, DockerItem.SECRET),
        Triple("Configs", state.configs, DockerItem.CONFIG)
    )) {
        if (stored == null) continue
        section(title, stored, { it.id }, "No ${title.lowercase()}") { item ->
            ListRow(
                title = item.name,
                subtitle = "Made ${item.created}",
                divider = false,
                trailing = {
                    val working = changing.busy[item.id]
                    if (working != null) {
                        Working(working)
                    } else {
                        ActionButton("Remove", { onChange(removeStoredChange(item, kind)) }, kind = ButtonKind.Outline)
                    }
                }
            )
        }
    }
}

@Composable
internal fun NodeSheet(node: DockerNode, onDismiss: () -> Unit, onChange: (Change) -> Unit) {
    fun choose(change: Change) {
        onDismiss()
        onChange(change)
    }
    Sheet(onDismiss, node.name, nodeLine(node)) {
        ActionButton(
            if (node.availability == "drain") "Make active" else "Drain",
            { choose(drainChange(node)) },
            Modifier.fillMaxWidth(),
            ButtonKind.Secondary
        )
        if (node.state == "down" && !node.manager) {
            ActionButton(
                "Remove from swarm",
                { choose(removeNodeChange(node)) },
                Modifier.fillMaxWidth(),
                ButtonKind.Destructive,
                icon = Lucide.Trash2
            )
        }
        ActionButton("Cancel", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

private fun nodeLine(node: DockerNode): String {
    val role = when {
        node.unreachable -> "Unreachable manager"
        node.leader -> "Leader"
        node.manager -> "Manager"
        else -> "Worker"
    }
    return "$role · ${node.availability}"
}
