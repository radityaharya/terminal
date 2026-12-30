package app.terminal.phone.servers

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.keys.PickKey
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Activity
import com.composables.icons.lucide.Bot
import com.composables.icons.lucide.Container
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Layers
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.SquareTerminal

/** One server and all that can be done with it. */
@Composable
fun ServerHub(server: Saved, nav: Nav) {
    val graph = LocalGraph.current
    Screen(server.title, onBack = nav::back, actions = { IconAction(Lucide.Pencil, "Edit", { nav.editServer(server.id) }) }) {
        val open = graph.sessions.of(server.id)
        val live = graph.connections.isOpen(server.id)
        Card {
            Column {
                Text(server.address, style = Type.mono, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(
                    if (live) "Connected" else "Not connected",
                    style = Type.small,
                    color = if (live) colors.success else colors.mutedForeground
                )
            }
            ActionButton(if (open.isEmpty()) "Connect" else "New terminal", {
                nav.newTerminal(server.id)
            }, Modifier.fillMaxWidth(), icon = Lucide.SquareTerminal)
        }
        if (open.isNotEmpty()) {
            Group("Open terminals") {
                open.forEachIndexed { index, session ->
                    ListRow(
                        session.title,
                        session.transcript.glance.ifEmpty { session.status.label },
                        Lucide.SquareTerminal,
                        divider =
                            index > 0,
                        onClick = { nav.terminal(session.key) }
                    )
                }
            }
        }
        Group("On this server") {
            ListRow("Files", "Browse, edit and find", Lucide.Folder, divider = false, onClick = { nav.feature(server.id, "files") })
            ListRow("Docker", "Containers, images and Swarm", Lucide.Container, onClick = { nav.feature(server.id, "docker") })
            ListRow("Monitor", "Load, processes and services", Lucide.Activity, onClick = { nav.feature(server.id, "monitor") })
            ListRow("Zellij", "Sessions and panes", Lucide.Layers, onClick = { nav.feature(server.id, "zellij") })
            ListRow("Ports", "Open a server’s web page here", Lucide.Network, onClick = { nav.feature(server.id, "ports") })
            ListRow("AI", "Ask about this server", Lucide.Sparkles, onClick = { nav.feature(server.id, "ai") })
            ListRow("OpenCode", "A coding agent on this server", Lucide.Bot, onClick = { nav.feature(server.id, "opencode") })
        }
        var key by remember { mutableStateOf(graph.profiles.serverKey(server.id)) }
        var picking by remember { mutableStateOf(false) }
        Group("Sign in") {
            ListRow(
                key?.substringAfterLast('/') ?: "Automatic",
                if (key ==
                    null
                ) {
                    "The server’s own key if it is here, then a password"
                } else {
                    "SSH key on this phone"
                },
                Lucide.KeyRound,
                divider = false,
                onClick = {
                    picking =
                        true
                }
            )
        }
        if (picking) {
            PickKey(key, { picking = false }) {
                graph.profiles.chooseServerKey(server.id, it)
                graph.connections.forget(server.id)
                key = it
                picking = false
            }
        }
    }
}
