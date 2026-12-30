package app.terminal.phone.docker

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.Toasts
import uniffi.terminal_core.Connection
import uniffi.terminal_core.Screen as Stream
import uniffi.terminal_core.Terminal

/** More than this and the clipboard refuses it. */
private const val COPY_LIMIT = 200_000

/**
 * A full-screen live log of `title`, a container or a service. `start` opens the stream on the connection; it is closed when the page
 * is left. `id` tells logs apart.
 */
@Composable
fun LogPage(server: Saved, id: String, title: String, onBack: () -> Unit, start: (Connection, Stream) -> Terminal) {
    val graph = LocalGraph.current
    val model = graphViewModel("log-${server.id}-$id") { LogsViewModel({ it.connections.get(server) }, start) }
    val state by model.state.collectAsStateWithLifecycle()
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(model, attempt) { model.follow() }
    LogsContent(
        title,
        state,
        LogCalls(
            back = onBack,
            find = model::find,
            step = model::step,
            copy = {
                val lines = state.lines.last(COPY_LIMIT)
                graph.copy(lines.joinToString("\n"))
                Toasts.show(if (lines.size == state.lines.size) "Copied ${lines.size} lines" else "Copied the last ${lines.size} lines")
            },
            copyLine = {
                graph.copy(it)
                Toasts.show("Copied the line")
            },
            retry = { attempt++ }
        )
    )
}
