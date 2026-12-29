package app.terminal.phone.servers

import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import app.terminal.phone.Nav
import app.terminal.phone.terminal.Sessions
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import com.composables.icons.lucide.Activity
import com.composables.icons.lucide.Container
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.Layers
import com.composables.icons.lucide.Bot
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.SquareTerminal

/** One server and all that can be done with it. */
@Composable
fun ServerHub(server: Saved, nav: Nav) {
    Screen(server.title, onBack = nav::back, actions = { IconAction(Lucide.Pencil, "Edit", { nav.editServer(server.id) }) }) {
        ActionButton("New terminal", { nav.newTerminal(server.id) }, Modifier.fillMaxWidth())
        val open = Sessions.of(server.id)
        if (open.isNotEmpty()) Group("Open terminals") {
            open.forEachIndexed { index, session ->
                ListRow(session.title, session.status.label, Lucide.SquareTerminal, divider = index > 0, onClick = { nav.terminal(session.key) })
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
    }
}
