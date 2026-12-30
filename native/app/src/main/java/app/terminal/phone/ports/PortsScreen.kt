package app.terminal.phone.ports

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connected
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection

/** Opens a port of the server on this phone, so that a browser here can show it. */
@Composable
fun PortsScreen(server: Saved, nav: Nav) {
    Screen("Ports", onBack = nav::back) {
        Connected(server) { connection -> PortsBody(server, connection) }
    }
}

@Composable
private fun PortsBody(server: Saved, connection: Connection) {
    val graph = LocalGraph.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var port by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val number = port.toIntOrNull()?.takeIf { it in 1..65535 }
    val mine = graph.forwards.all.filter { it.serverId == server.id }

    /** Opens the port here, or reuses the one already open, and shows it in the browser. */
    fun open(remote: Int) {
        val existing = mine.firstOrNull { it.remote.toInt() == remote }
        if (existing != null) {
            browse(context, existing.local)?.let { problem = it }
            return
        }
        busy = true
        scope.launch {
            try {
                val forward = withContext(Dispatchers.IO) { connection.forward(remote.toUShort(), 0u) }
                val entry = Forwards.Open(server.id, forward.remotePort(), forward.localPort(), forward)
                graph.forwards.all.add(entry)
                problem = browse(context, entry.local)
            } catch (failed: Exception) {
                problem = failed.message ?: "Couldn’t open port $remote."
            }
            busy = false
        }
    }

    Text(
        "Type the port your program listens on, on this server. It opens at 127.0.0.1 on this phone.",
        style = Type.small,
        color = colors.mutedForeground
    )
    problem?.let { Notice(it) }
    Field(
        port,
        { port = it.filter { character -> character.isDigit() }.take(5) },
        "Port on the server",
        options = KeyboardOptions(keyboardType = KeyboardType.Number)
    )
    ActionButton(
        "Open in browser",
        { number?.let { open(it) } },
        Modifier.fillMaxWidth(),
        enabled = number != null && !busy
    )
    if (number == null && port.isNotEmpty()) Text("A port is a number from 1 to 65535.", style = Type.small, color = colors.destructive)

    if (mine.isEmpty()) {
        Empty("No ports open", "A port you open stays open until you stop it, even after you leave this screen.")
    } else {
        Group("Open") {
            mine.forEachIndexed { index, entry ->
                ListRow(
                    title = "Port ${entry.remote} on the server",
                    subtitle = "127.0.0.1:${entry.local} on this phone. Tap to open it.",
                    icon = Lucide.Network,
                    divider = index > 0,
                    onClick = { problem = browse(context, entry.local) },
                    trailing = { ActionButton("Stop", { graph.forwards.stop(entry) }, kind = ButtonKind.Outline) }
                )
            }
        }
    }
}

/** Opens `http://127.0.0.1:local` in a browser. Returns why it couldn’t, or null when it could. */
private fun browse(context: Context, local: UShort): String? {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse("http://127.0.0.1:$local"))
    return try {
        context.startActivity(intent)
        null
    } catch (missing: ActivityNotFoundException) {
        "No app on this phone opens web addresses. The port is open at 127.0.0.1:$local."
    }
}
