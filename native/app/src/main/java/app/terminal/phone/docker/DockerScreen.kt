package app.terminal.phone.docker

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connected
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Container
import com.composables.icons.lucide.Layers
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network
import com.composables.icons.lucide.RotateCw
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerNetwork

/** The pages of Docker, one on top of another. Back goes to the one below. */
internal sealed interface DockerPage {
    object Home : DockerPage

    object Swarm : DockerPage

    data class Service(val id: String, val name: String) : DockerPage

    data class ContainerLog(val id: String, val name: String) : DockerPage

    data class ServiceLog(val id: String, val name: String) : DockerPage
}

/** What a page needs: the server's connection, and how to move around. */
internal class DockerCtx(
    val server: Saved,
    val connection: Connection,
    val nav: Nav,
    val open: (DockerPage) -> Unit,
    val back: () -> Unit,
    /** Something changed on the server, so the lists are read again. */
    val changed: () -> Unit
)

/**
 * A change that asks first. `perform` runs off the main thread and may throw with a sentence.
 * `leave` is for a change that takes away the page it was asked on, so the page is left after it.
 */
internal class Ask(
    val title: String,
    val detail: String,
    val action: String,
    val destructive: Boolean = true,
    val leave: Boolean = false,
    val perform: () -> Unit
)

/** What a list row shows when it is opened: its lines, and the removal if there is one. */
internal class Entry(val title: String, val subtitle: String, val details: List<String>, val remove: Ask?)

/** Runs a call that blocks, off the main thread, and keeps what it said or why it failed. */
internal suspend fun <T> fetch(block: () -> T): Result<T> = withContext(Dispatchers.IO) {
    try {
        Result.success(block())
    } catch (failed: Exception) {
        Result.failure(failed)
    }
}

/** Does something that changes the server, off the main thread. Says why it didn't finish. */
internal fun CoroutineScope.change(block: () -> Unit, onError: (String) -> Unit, onDone: () -> Unit) {
    launch {
        try {
            withContext(Dispatchers.IO) { block() }
            onDone()
        } catch (failed: Exception) {
            onError(failed.message ?: "Docker didn’t finish that.")
        }
    }
}

/** The state of a container, as a word. Colour only adds to it. */
@Composable
internal fun StateTag(state: String) {
    val tint = when (state) {
        "running", "ready", "complete" -> colors.success
        "exited", "dead", "failed", "rejected", "down" -> colors.destructive
        else -> colors.mutedForeground
    }
    Text(state, style = Type.label, color = tint)
}

@Composable
fun DockerScreen(server: Saved, nav: Nav) {
    val pages = remember(server.id) { mutableStateListOf<DockerPage>(DockerPage.Home) }
    var version by remember(server.id) { mutableIntStateOf(0) }
    val back: () -> Unit = { if (pages.size > 1) pages.removeAt(pages.lastIndex) else nav.back() }
    BackHandler(enabled = pages.size > 1, onBack = back)
    val open: (DockerPage) -> Unit = { pages.add(it) }
    val changed: () -> Unit = { version++ }

    fun context(connection: Connection) = DockerCtx(server, connection, nav, open, back, changed)

    when (val page = pages.last()) {
        DockerPage.Home -> Screen("Docker", onBack = back, scroll = false, actions = { IconAction(Lucide.RotateCw, "Refresh", changed) }) {
            Connected(server) { connection -> DockerHome(context(connection), version) }
        }

        DockerPage.Swarm -> Screen("Swarm", onBack = back) {
            Connected(server) { connection -> SwarmContent(context(connection), version) }
        }

        is DockerPage.Service -> Screen(page.name, onBack = back) {
            Connected(server) { connection -> ServiceContent(context(connection), page.id, page.name, version) }
        }

        is DockerPage.ContainerLog -> LogPage(server, page.name, back) { connection, sink ->
            connection.dockerContainerLogs(page.id, sink)
        }

        is DockerPage.ServiceLog -> LogPage(server, page.name, back) { connection, sink ->
            connection.dockerServiceLogs(page.id, sink)
        }
    }
}

@Composable
private fun DockerHome(ctx: DockerCtx, version: Int) {
    var tab by remember(ctx.server.id) { mutableStateOf("containers") }
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(16.dp)) {
            Segmented(
                listOf("containers" to "Containers", "images" to "Images", "volumes" to "Volumes", "networks" to "Networks"),
                tab
            ) { tab = it }
        }
        when (tab) {
            "containers" -> ContainersTab(ctx, version)

            "images" -> Resources(ctx, version, "No images", "Images show here once one is pulled or built.") { connection ->
                imageEntries(connection)
            }

            "volumes" -> Resources(ctx, version, "No volumes", "Volumes keep data that containers write.") { connection ->
                volumeEntries(connection)
            }

            else -> Resources(ctx, version, "No networks", "Networks let containers talk to each other.") { connection ->
                networkEntries(connection)
            }
        }
    }
}

@Composable
private fun ColumnScope.ContainersTab(ctx: DockerCtx, version: Int) {
    val scope = rememberCoroutineScope()
    var containers by remember { mutableStateOf<List<DockerContainer>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var selected by remember { mutableStateOf<DockerContainer?>(null) }
    var project by remember { mutableStateOf<String?>(null) }
    var ask by remember { mutableStateOf<Ask?>(null) }

    LaunchedEffect(version) {
        // Read again every few seconds, so a container that stops shows as stopped.
        while (true) {
            fetch { ctx.connection.dockerContainers() }
                .onSuccess {
                    containers = it
                    error = null
                }
                .onFailure { error = it.message ?: "Couldn’t read the containers." }
            delay(5_000)
        }
    }

    val list = containers
    LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item(key = "swarm") {
            Group {
                ListRow(
                    title = "Swarm",
                    subtitle = "Nodes, services, stacks, secrets and configs",
                    icon = Lucide.Network,
                    divider = false,
                    onClick = { ctx.open(DockerPage.Swarm) }
                )
            }
        }
        notice?.let { text -> item(key = "notice") { Notice(text) } }
        error?.let { text -> item(key = "error") { Notice(text, retry = ctx.changed) } }
        if (list == null && error == null) item(key = "loading") { Loading("Reading containers…") }
        if (list != null && list.isEmpty()) {
            item(key = "empty") { Empty("No containers", "Containers show here once Docker has made one.") }
        }
        if (list != null) {
            val (composed, standalone) = list.partition { it.project != null }
            for ((name, members) in composed.groupBy { it.project.orEmpty() }.toSortedMap()) {
                item(key = "project-$name") {
                    ContainerGroup(
                        title = "Project $name",
                        members = members,
                        manage = { project = name },
                        open = { selected = it }
                    )
                }
            }
            if (standalone.isNotEmpty()) {
                item(key = "standalone") { ContainerGroup("Standalone", standalone, manage = null, open = { selected = it }) }
            }
        }
    }

    selected?.let { container ->
        ContainerSheet(
            ctx = ctx,
            container = container,
            onDismiss = { selected = null },
            ask = {
                ask = it
                selected = null
            }
        )
    }
    project?.let { name ->
        val members = list.orEmpty().filter { it.project == name }
        ProjectSheet(
            ctx = ctx,
            name = name,
            members = members,
            onDismiss = { project = null },
            ask = {
                ask = it
                project = null
            }
        )
    }
    ask?.let { pending ->
        Confirm(pending.title, pending.detail, pending.action, onDismiss = { ask = null }, destructive = pending.destructive) {
            notice = null
            scope.change(pending.perform, { notice = it }, ctx.changed)
        }
    }
}

@Composable
private fun ContainerGroup(title: String, members: List<DockerContainer>, manage: (() -> Unit)?, open: (DockerContainer) -> Unit) {
    Group(title) {
        if (manage != null) {
            ListRow(
                title = "Manage project",
                subtitle = "${members.count { it.state == "running" }} of ${members.size} running",
                icon = Lucide.Layers,
                divider = false,
                onClick = manage
            )
        }
        members.forEachIndexed { index, container ->
            ListRow(
                title = container.service ?: container.name,
                subtitle = "${container.name} · ${container.image} · ${container.status}",
                icon = Lucide.Container,
                divider = manage != null || index > 0,
                trailing = { StateTag(container.state) },
                onClick = { open(container) }
            )
        }
    }
}

@Composable
private fun ContainerSheet(ctx: DockerCtx, container: DockerContainer, onDismiss: () -> Unit, ask: (Ask) -> Unit) {
    val running = container.state == "running"
    Sheet(onDismiss) {
        Text(container.name, style = Type.headline, color = colors.foreground)
        Text("${container.image} · ${container.status}", style = Type.small, color = colors.mutedForeground)
        if (running) {
            ActionButton("Open a shell", {
                onDismiss()
                ctx.nav.newTerminal(ctx.server.id, ctx.connection.dockerExecCommand(container.id), "Shell · ${container.name}")
            }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
        }
        ActionButton("View logs", {
            onDismiss()
            ctx.open(DockerPage.ContainerLog(container.id, container.name))
        }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
        if (running) {
            ActionButton("Restart", {
                ask(containerAsk(ctx, container, DockerAction.RESTART))
            }, Modifier.fillMaxWidth(), ButtonKind.Outline)
            ActionButton("Stop", { ask(containerAsk(ctx, container, DockerAction.STOP)) }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        } else {
            ActionButton("Start", { ask(containerAsk(ctx, container, DockerAction.START)) }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        }
        ActionButton("Remove", { ask(containerAsk(ctx, container, DockerAction.REMOVE)) }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
    }
}

private fun containerAsk(ctx: DockerCtx, container: DockerContainer, action: DockerAction): Ask = when (action) {
    DockerAction.START -> Ask("Start ${container.name}?", "It runs again with the settings it was made with.", "Start", false) {
        ctx.connection.dockerContainerAct(container.id, action)
    }

    DockerAction.STOP -> Ask("Stop ${container.name}?", "It gets a chance to end what it is doing. Its data stays.", "Stop") {
        ctx.connection.dockerContainerAct(container.id, action)
    }

    DockerAction.RESTART -> Ask("Restart ${container.name}?", "It stops and starts again, so what it is doing is cut short.", "Restart") {
        ctx.connection.dockerContainerAct(container.id, action)
    }

    DockerAction.REMOVE -> Ask(
        "Remove ${container.name}?",
        "The container is deleted. Volumes it uses stay. Docker refuses while it runs.",
        "Remove"
    ) {
        ctx.connection.dockerContainerAct(container.id, action)
    }
}

@Composable
private fun ProjectSheet(ctx: DockerCtx, name: String, members: List<DockerContainer>, onDismiss: () -> Unit, ask: (Ask) -> Unit) {
    val connection = ctx.connection
    Sheet(onDismiss) {
        Text(name, style = Type.headline, color = colors.foreground)
        Text(
            "${members.size} containers · ${members.count {
                it.state == "running"
            }} running",
            style = Type.small,
            color = colors.mutedForeground
        )
        ActionButton("Start all", {
            ask(
                Ask("Start $name?", "Its containers start in Compose’s order.", "Start", false) {
                    connection.dockerProjectAct(name, DockerAction.START)
                }
            )
        }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        ActionButton("Restart all", {
            ask(
                Ask("Restart $name?", "Its containers stop and start again, in Compose’s order.", "Restart") {
                    connection.dockerProjectAct(name, DockerAction.RESTART)
                }
            )
        }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        ActionButton("Stop all", {
            ask(
                Ask("Stop $name?", "Its containers stop. Their data stays.", "Stop") {
                    connection.dockerProjectAct(name, DockerAction.STOP)
                }
            )
        }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        ActionButton("Take down", {
            ask(
                Ask("Take down $name?", "Its containers and networks are removed. Its volumes stay.", "Take down") {
                    connection.dockerProjectAct(name, DockerAction.REMOVE)
                }
            )
        }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
    }
}

/** A list of things that are not containers. Opening one shows its details and how to remove it. */
@Composable
private fun ColumnScope.Resources(ctx: DockerCtx, version: Int, empty: String, hint: String, load: (Connection) -> List<Entry>) {
    val scope = rememberCoroutineScope()
    var entries by remember { mutableStateOf<List<Entry>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var chosen by remember { mutableStateOf<Entry?>(null) }
    var ask by remember { mutableStateOf<Ask?>(null) }

    LaunchedEffect(version) {
        fetch { load(ctx.connection) }
            .onSuccess {
                entries = it
                error = null
            }
            .onFailure { error = it.message ?: "Couldn’t read them." }
    }

    val list = entries
    LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        notice?.let { text -> item(key = "notice") { Notice(text) } }
        error?.let { text -> item(key = "error") { Notice(text, retry = ctx.changed) } }
        if (list == null && error == null) item(key = "loading") { Loading("Reading…") }
        if (list != null && list.isEmpty()) item(key = "empty") { Empty(empty, hint) }
        if (list != null && list.isNotEmpty()) {
            item(key = "list") {
                Group {
                    list.forEachIndexed { index, entry ->
                        ListRow(title = entry.title, subtitle = entry.subtitle, divider = index > 0, onClick = { chosen = entry })
                    }
                }
            }
        }
    }

    chosen?.let { entry ->
        Sheet({ chosen = null }) {
            Text(entry.title, style = Type.headline, color = colors.foreground)
            entry.details.forEach { Text(it, style = Type.small, color = colors.mutedForeground) }
            entry.remove?.let { removal ->
                ActionButton("Remove", {
                    chosen = null
                    ask = removal
                }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
            }
        }
    }
    ask?.let { pending ->
        Confirm(pending.title, pending.detail, pending.action, onDismiss = { ask = null }, destructive = pending.destructive) {
            notice = null
            scope.change(pending.perform, { notice = it }, ctx.changed)
        }
    }
}

private fun usedBy(names: List<String>) = if (names.isEmpty()) "Not used" else "Used by ${names.joinToString()}"

private fun imageEntries(connection: Connection): List<Entry> = connection.dockerImages().map { image ->
    val short = image.id.removePrefix("sha256:").take(12)
    Entry(
        title = image.tags.firstOrNull() ?: "Untagged $short",
        subtitle = "${image.size} · ${image.created}",
        details = listOf(short) + image.tags,
        remove = Ask("Remove this image?", "Docker refuses it while a container uses it.", "Remove") {
            connection.dockerRemove(DockerItem.IMAGE, image.id)
        }
    )
}

private fun volumeEntries(connection: Connection): List<Entry> = connection.dockerVolumes().map { volume ->
    Entry(
        title = volume.name,
        subtitle = "${volume.driver} · ${usedBy(volume.usedBy)}",
        details = listOfNotNull(volume.project?.let { "Project $it" }),
        remove = Ask("Remove this volume?", "Its data is deleted. Docker refuses it while a container uses it.", "Remove") {
            connection.dockerRemove(DockerItem.VOLUME, volume.name)
        }
    )
}

private fun networkEntries(connection: Connection): List<Entry> = connection.dockerNetworks().map { network: DockerNetwork ->
    Entry(
        title = network.name,
        subtitle = if (network.builtIn) "${network.driver} · Comes with Docker" else "${network.driver} · ${usedBy(network.usedBy)}",
        details = listOfNotNull(network.project?.let { "Project $it" }),
        remove = if (network.builtIn) {
            null
        } else {
            Ask("Remove this network?", "Docker refuses it while a container is joined to it.", "Remove") {
                connection.dockerRemove(DockerItem.NETWORK, network.id)
            }
        }
    )
}
