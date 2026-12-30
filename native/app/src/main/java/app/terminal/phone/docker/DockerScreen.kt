package app.terminal.phone.docker

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Toasts

@Composable
fun DockerScreen(server: Saved, nav: Nav) {
    val graph = LocalGraph.current
    val model = graphViewModel("docker-${server.id}") {
        DockerViewModel(server.id, { it.connections.get(server) }, { it.connections.forget(server.id) }, it.forwards)
    }
    val state by model.state.collectAsStateWithLifecycle()
    val changing by model.changes.state.collectAsStateWithLifecycle()
    val back: () -> Unit = { if (state.pages.size > 1) model.back() else nav.back() }
    BackHandler(enabled = state.pages.size > 1, onBack = back)
    Browse(state.browse, model::browsed)
    val copy: (String) -> Unit = {
        graph.copy(it)
        Toasts.show("Copied")
    }

    val page = state.pages.last()
    // Only the pages that show the containers keep reading them.
    if (page is DockerPage.Container || (page is DockerPage.Home && state.tab == "containers")) {
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        LaunchedEffect(lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { model.watch() } }
    }

    when (page) {
        DockerPage.Home -> Home(server, model, state, changing, copy, back)

        is DockerPage.Container -> {
            val container = (state.containers as? Containers.Ready)?.list?.find { it.id == page.id }
            ContainerDetail(
                container,
                state.joined,
                changing,
                DetailCalls(
                    back = back,
                    logs = { container?.let { model.open(DockerPage.ContainerLog(it.id, it.label)) } },
                    shell = {
                        container?.let { shown ->
                            model.shellCommand(shown.id) { nav.newTerminal(server.id, it, "Shell · ${shown.label}") }
                        }
                    },
                    act = { action -> container?.let { model.act(it, action) } },
                    openPort = model::openPort,
                    retryChange = model.changes::run
                )
            )
        }

        is DockerPage.Service -> ServicePage(server, page, { model.open(DockerPage.ServiceLog(page.id, page.name)) }, back)

        is DockerPage.ContainerLog -> LogPage(server, "container-${page.id}", page.name, back) { connection, sink ->
            connection.dockerContainerLogs(page.id, sink)
        }

        is DockerPage.ServiceLog -> LogPage(server, "service-${page.id}", page.name, back) { connection, sink ->
            connection.dockerServiceLogs(page.id, sink)
        }
    }

    changing.asking?.let { change ->
        Confirm(change.title, change.detail, change.action, model.changes::dismiss, change.destructive) { model.changes.run(change) }
    }
}

@Composable
private fun Home(server: Saved, model: DockerViewModel, state: DockerState, changing: Changing, copy: (String) -> Unit, back: () -> Unit) {
    var project by remember { mutableStateOf<ContainerGroup?>(null) }
    when (state.tab) {
        "containers" -> DockerHome(state.tab, model::show, back, state.refreshing, model::refresh) {
            ContainerList(
                state,
                changing,
                ContainerCalls(
                    filter = model::filter,
                    toggle = model::toggle,
                    open = { model.open(DockerPage.Container(it.id)) },
                    project = { project = it },
                    copy = copy,
                    retry = model::retry,
                    retryChange = model.changes::run
                )
            )
        }

        "swarm" -> SwarmTab(server, state.tab, model::show, back, copy) { id, name -> model.open(DockerPage.Service(id, name)) }

        else -> ResourcesTab(server, state.tab, model::show, back, copy)
    }
    project?.let { group -> ProjectSheet(group, { project = null }) { model.actOnProject(group, it) } }
}

@Composable
private fun ResourcesTab(server: Saved, kind: String, onTab: (String) -> Unit, back: () -> Unit, copy: (String) -> Unit) {
    val model = graphViewModel("docker-resources-${server.id}") { ResourcesViewModel { it.connections.get(server) } }
    val state by model.state.collectAsStateWithLifecycle()
    val changing by model.changes.state.collectAsStateWithLifecycle()
    LaunchedEffect(kind) { model.load(kind) }
    DockerHome(kind, onTab, back, refreshing = false, onRefresh = { model.load(kind) }) {
        ResourceList(
            kind,
            state[kind] ?: Resources.Loading,
            changing,
            onRemove = model.changes::ask,
            onRetry = { if (it == null) model.load(kind) else model.changes.run(it) },
            onCopy = copy
        )
    }
    changing.asking?.let { change ->
        Confirm(change.title, change.detail, change.action, model.changes::dismiss) { model.changes.run(change) }
    }
}

/** Opens a port that was carried to this phone in the browser. */
@Composable
private fun Browse(port: Int?, onDone: () -> Unit) {
    val context = LocalContext.current
    LaunchedEffect(port) {
        if (port != null) {
            browse(context, port)
            onDone()
        }
    }
}

private fun browse(context: Context, port: Int) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("http://127.0.0.1:$port")))
    } catch (missing: ActivityNotFoundException) {
        Toasts.show("No browser here. The port is open at 127.0.0.1:$port")
    }
}
