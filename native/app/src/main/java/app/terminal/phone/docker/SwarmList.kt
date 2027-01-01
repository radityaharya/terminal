package app.terminal.phone.docker

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Dot
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.listPadding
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
    var chosen by remember { mutableStateOf<Resource?>(null) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = listPadding()) {
        changing.failed?.let { (change, why) ->
            item(key = "change-failed") {
                Notice(change.failure(why), retry = { onRetry(change) })
            }
        }
        when (state) {
            Swarm.Loading -> item(key = "loading") { Skeleton(6, Modifier.padding(horizontal = ROW_MARGIN)) }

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

                    DockerSwarmState.MANAGER -> manager(state, changing, { node = it }, onService) { chosen = it }
                }
            }
        }
    }
    node?.let { NodeSheet(it, { node = null }, onChange) }
    chosen?.let { ResourceSheet(it, { chosen = null }, onChange) }
}

@Composable
private fun Worker(swarm: DockerSwarm) {
    val managers = swarm.managers.joinToString()
    Empty("A worker", "Only a manager can show the swarm." + if (managers.isEmpty()) "" else " Managers: $managers.")
}

/** Rows under a title, which stay lazy however many there are. */
private fun <T> LazyListScope.section(title: String, items: List<T>, key: (T) -> String, row: @Composable (T) -> Unit) {
    item(key = "title-$title") { SectionTitle(title, if (items.isEmpty()) "None" else null) }
    items(items, key = { "$title-${key(it)}" }) { row(it) }
}

private fun LazyListScope.manager(
    state: Swarm.Ready,
    changing: Changing,
    onNode: (DockerNode) -> Unit,
    onService: (DockerService) -> Unit,
    onKept: (Resource) -> Unit
) {
    val swarm = state.swarm
    section("Nodes", swarm.nodes, { it.id }) { node ->
        val state = node.state.replaceFirstChar(Char::uppercase)
        val ready = node.state == "ready"
        ListRow(
            node.name,
            value = changing.busy[node.id] ?: if (ready) nodeLine(node) else state,
            subtitleColor = if (ready) colors.mutedForeground else colors.destructive,
            dot = Dot(if (ready) colors.success else colors.destructive, state),
            onClick = { onNode(node) }
        )
    }
    section("Services", swarm.services, { it.id }) { service ->
        val whole = service.running >= service.wanted
        val count = "${service.running} of ${service.wanted}"
        ListRow(
            service.name,
            value = if (whole) shortImage(service.image) else "$count running",
            subtitleColor = if (whole) colors.mutedForeground else colors.warning,
            dot = Dot(if (whole) colors.success else colors.warning, "$count running"),
            onClick = { onService(service) }
        )
    }
    section("Stacks", swarm.stacks, { it.name }) { item ->
        val resource = stack(item, swarm.services)
        KeptRow(resource, changing) { onKept(resource) }
    }
    for ((title, stored, kind) in listOf(
        Triple("Secrets", state.secrets, DockerItem.SECRET),
        Triple("Configs", state.configs, DockerItem.CONFIG)
    )) {
        if (stored == null) continue
        section(title, stored, { it.id }) { item ->
            val resource = stored(item, kind)
            KeptRow(resource, changing) { onKept(resource) }
        }
    }
}

@Composable
private fun KeptRow(resource: Resource, changing: Changing, onClick: () -> Unit) {
    val value = changing.busy[resource.id] ?: resource.subtitle.takeIf { resource.since == null }
    ListRow(resource.title, value = value, since = resource.since, onClick = onClick)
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
                ButtonKind.Destructive
            )
        }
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
