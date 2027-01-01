package app.terminal.phone.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.LocalGraph
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.LocalBare
import app.terminal.phone.ui.Notice
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection

/**
 * Shows `content` once logged in to `server`, and before that a spinner or why it failed. Put it
 * inside a [app.terminal.phone.ui.Screen]. Calls on the connection block, so make them inside
 * `withContext(Dispatchers.IO)` and catch `Exception`.
 */
@Composable
fun Connected(server: Saved, content: @Composable (Connection) -> Unit) {
    val connections = LocalGraph.current.connections
    var connection by remember(server.id) { mutableStateOf<Connection?>(null) }
    var error by remember(server.id) { mutableStateOf<String?>(null) }
    var attempt by remember(server.id) { mutableIntStateOf(0) }
    LaunchedEffect(server.id, attempt) {
        error = null
        try {
            connection = withContext(Dispatchers.IO) { connections.get(server) }
        } catch (failed: Exception) {
            error = failed.message ?: "Couldn’t connect."
        }
    }
    val ready = connection
    when {
        error != null -> Box(if (LocalBare.current) Modifier.padding(16.dp) else Modifier) { Notice(error!!, retry = { attempt++ }) }
        ready == null -> Loading("Connecting to ${server.title}…")
        else -> content(ready)
    }
}
