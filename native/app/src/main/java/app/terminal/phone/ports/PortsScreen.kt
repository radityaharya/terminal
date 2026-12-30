package app.terminal.phone.ports

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.net.toUri
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved

/** Opens ports of the server on this phone, so that a browser here can show what listens there. */
@Composable
fun PortsScreen(server: Saved, nav: Nav) {
    val context = LocalContext.current
    val app = context.applicationContext
    val model = graphViewModel(key = "ports-${server.id}") { graph ->
        PortsViewModel(
            server.title,
            server.id,
            { graph.connections.get(server) },
            graph.forwards,
            RecentPorts(app.getSharedPreferences("ports", Context.MODE_PRIVATE))
        )
    }
    val state by model.state.collectAsStateWithLifecycle()
    val graph = LocalGraph.current

    fun show(remote: Int, local: Int) {
        val intent = Intent(Intent.ACTION_VIEW, "http://127.0.0.1:$local".toUri())
        try {
            context.startActivity(intent)
        } catch (missing: ActivityNotFoundException) {
            model.problem(remote, "No app on this phone opens web addresses. The port is open at 127.0.0.1:$local.")
        }
    }

    PortsContent(
        state = state,
        onBack = nav::back,
        onOpen = { remote -> model.open(remote, { local -> show(remote, local) }) },
        onCopy = { graph.copy("http://${it.address}") },
        onStop = model::stop
    )
}
