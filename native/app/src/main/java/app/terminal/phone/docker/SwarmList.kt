package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Activity
import com.composables.icons.lucide.Layers
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.Settings
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerNode
import uniffi.terminal_core.DockerService
import uniffi.terminal_core.DockerStack
import uniffi.terminal_core.DockerStored
import uniffi.terminal_core.DockerSwarm
import uniffi.terminal_core.DockerSwarmState

private class Vault(val secrets: List<DockerStored>, val configs: List<DockerStored>)

/** The swarm this server is in: its nodes, services, stacks, secrets and configs. */
@Composable
internal fun SwarmContent(ctx: DockerCtx, version: Int) {
    val scope = rememberCoroutineScope()
    var swarm by remember { mutableStateOf<DockerSwarm?>(null) }
    var vault by remember { mutableStateOf<Vault?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var node by remember { mutableStateOf<DockerNode?>(null) }
    var ask by remember { mutableStateOf<Ask?>(null) }

    LaunchedEffect(version) {
        val found = fetch { ctx.connection.dockerSwarm() }
        found.onFailure { error = it.message ?: "Couldn’t read the swarm." }
        found.onSuccess {
            swarm = it
            error = null
        }
        if (found.getOrNull()?.state == DockerSwarmState.MANAGER) {
            fetch { Vault(ctx.connection.dockerSecrets(), ctx.connection.dockerConfigs()) }.onSuccess { vault = it }
        }
    }

    val current = swarm
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        notice?.let { Notice(it) }
        error?.let { Notice(it, retry = ctx.changed) }
        if (current == null) {
            if (error == null) Loading("Reading the swarm…")
        } else {
            when (current.state) {
                DockerSwarmState.NONE -> Empty(
                    "Not in a swarm",
                    "This server isn’t part of a swarm, so there are no nodes or services to show."
                )

                DockerSwarmState.LOCKED -> Notice("This swarm is locked. Unlock it on a manager, then look here again.")

                DockerSwarmState.BROKEN -> Notice(current.error ?: "The swarm is broken.", retry = ctx.changed)

                DockerSwarmState.WORKER -> Card("Worker") {
                    Text("Only a manager can show the swarm.", style = Type.small, color = colors.mutedForeground)
                    if (current.managers.isNotEmpty()) {
                        Text("Managers: ${current.managers.joinToString()}", style = Type.small, color = colors.mutedForeground)
                    }
                }

                DockerSwarmState.MANAGER -> {
                    Group("Nodes") {
                        if (current.nodes.isEmpty()) Note("No nodes.")
                        current.nodes.forEachIndexed { index, item ->
                            ListRow(title = item.name, subtitle = nodeLine(item), icon = Lucide.Server, divider = index > 0, onClick = {
                                node =
                                    item
                            })
                        }
                    }
                    Group("Services") {
                        if (current.services.isEmpty()) Note("No services.")
                        current.services.forEachIndexed { index, item ->
                            ListRow(
                                title = item.name,
                                subtitle = serviceLine(item),
                                icon = Lucide.Activity,
                                divider = index > 0,
                                onClick = { ctx.open(DockerPage.Service(item.id, item.name)) }
                            )
                        }
                    }
                    Group("Stacks") {
                        if (current.stacks.isEmpty()) Note("No stacks.")
                        current.stacks.forEachIndexed { index, stack ->
                            ListRow(
                                title = stack.name,
                                subtitle = stackLine(stack),
                                icon = Lucide.Layers,
                                divider = index > 0,
                                onClick = { ask = stackAsk(ctx, stack) }
                            )
                        }
                    }
                    vault?.let { stored ->
                        Group("Secrets") {
                            if (stored.secrets.isEmpty()) Note("No secrets.")
                            stored.secrets.forEachIndexed { index, secret ->
                                ListRow(
                                    title = secret.name,
                                    subtitle = "Made ${secret.created}",
                                    icon = Lucide.Settings,
                                    divider =
                                        index > 0,
                                    onClick = { ask = storedAsk(ctx, secret, DockerItem.SECRET) }
                                )
                            }
                        }
                        Group("Configs") {
                            if (stored.configs.isEmpty()) Note("No configs.")
                            stored.configs.forEachIndexed { index, config ->
                                ListRow(
                                    title = config.name,
                                    subtitle = "Made ${config.created}",
                                    icon = Lucide.Settings,
                                    divider =
                                        index > 0,
                                    onClick = { ask = storedAsk(ctx, config, DockerItem.CONFIG) }
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    node?.let { item ->
        Sheet({ node = null }) {
            Text(item.name, style = Type.headline, color = colors.foreground)
            Text(nodeLine(item), style = Type.small, color = colors.mutedForeground)
            if (item.availability == "drain") {
                ActionButton("Make active", {
                    node = null
                    ask = Ask("Make ${item.name} active?", "It takes new tasks again.", "Make active", false) {
                        ctx.connection.dockerNodeAvailability(item.id, false)
                    }
                }, Modifier.fillMaxWidth(), ButtonKind.Outline)
            } else {
                ActionButton("Drain", {
                    node = null
                    ask = Ask("Drain ${item.name}?", "Its tasks move to other nodes, and it takes no new ones.", "Drain") {
                        ctx.connection.dockerNodeAvailability(item.id, true)
                    }
                }, Modifier.fillMaxWidth(), ButtonKind.Outline)
            }
            if (item.state == "down" && !item.manager) {
                ActionButton("Remove from swarm", {
                    node = null
                    ask = Ask("Remove ${item.name}?", "It leaves the swarm. It can join again later.", "Remove") {
                        ctx.connection.dockerRemove(DockerItem.NODE, item.id)
                    }
                }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
            }
        }
    }

    ask?.let { pending ->
        Confirm(pending.title, pending.detail, pending.action, onDismiss = { ask = null }, destructive = pending.destructive) {
            notice = null
            scope.change(pending.perform, { notice = it }, if (pending.leave) ctx.back else ctx.changed)
        }
    }
}

@Composable
private fun Note(text: String) {
    Text(text, Modifier.padding(horizontal = 16.dp, vertical = 12.dp), style = Type.small, color = colors.mutedForeground)
}

private fun nodeLine(item: DockerNode): String {
    val role = when {
        item.unreachable -> "Unreachable manager"
        item.leader -> "Leader"
        item.manager -> "Manager"
        else -> "Worker"
    }
    return "$role · ${item.availability} · ${item.state}"
}

private fun serviceLine(item: DockerService): String {
    val stack = item.stack?.let { " · $it" }.orEmpty()
    return "${item.image} · ${item.running}/${item.wanted} · ${item.mode}$stack"
}

private fun stackLine(stack: DockerStack): String = "${stack.services} services · Tap to remove"

private fun stackAsk(ctx: DockerCtx, stack: DockerStack): Ask = Ask(
    "Remove stack ${stack.name}?",
    "Its services, secrets, configs and networks are removed. Volumes stay.",
    "Remove"
) {
    ctx.connection.dockerRemove(DockerItem.STACK, stack.name)
}

private fun storedAsk(ctx: DockerCtx, stored: DockerStored, kind: DockerItem): Ask = Ask(
    "Remove ${stored.name}?",
    "Services that use it can stop working. Docker refuses while one still uses it.",
    "Remove"
) {
    ctx.connection.dockerRemove(kind, stored.id)
}
