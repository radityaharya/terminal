package app.terminal.phone.zellij

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved

/** Zellij’s sessions on the server: attach, bring back, start, end and delete. */
@Composable
fun ZellijScreen(server: Saved, nav: Nav) {
    val model = graphViewModel(key = "zellij-${server.id}") { graph ->
        ZellijViewModel(server.title) { graph.connections.get(server) }
    }
    val state by model.state.collectAsStateWithLifecycle()
    val graph = LocalGraph.current
    // Also after coming back from a session’s terminal.
    LaunchedEffect(model) { model.refresh() }
    ZellijContent(
        state = state,
        actions = ZellijActions(
            back = nav::back,
            refresh = model::refresh,
            show = model::show,
            start = { name, mode -> model.start(name, mode) { command, title -> nav.newTerminal(server.id, command, title) } },
            end = model::end,
            delete = model::delete,
            copy = graph::copy
        )
    )
}
