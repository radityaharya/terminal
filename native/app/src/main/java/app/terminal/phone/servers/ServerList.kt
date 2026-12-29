package app.terminal.phone.servers

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import app.terminal.phone.Nav
import app.terminal.phone.Net
import app.terminal.phone.terminal.Sessions
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Server

@Composable
fun ServerList(servers: Servers, nav: Nav) {
    var query by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<Saved?>(null) }
    var deleting by remember { mutableStateOf<Saved?>(null) }
    val haptics = LocalHapticFeedback.current
    Screen("Servers", actions = { IconAction(Lucide.Plus, "Add a server", { nav.editServer(null) }) }) {
        if (servers.all.isEmpty()) {
            Empty("No servers yet") { ActionButton("Add a server", { nav.editServer(null) }) }
            return@Screen
        }
        if (servers.all.size > 5) Field(query, { query = it }, "Search name or address")
        val shown = servers.all.filter { query.isBlank() || it.title.contains(query, true) || it.address.contains(query, true) || it.group.contains(query, true) }
        if (shown.isEmpty()) Empty("Nothing found")
        for ((group, members) in shown.groupBy { it.group }.toSortedMap()) Group(group.ifBlank { null }) {
            members.forEachIndexed { index, server ->
                val live = Net.connected(server.id) || Sessions.of(server.id).isNotEmpty()
                ListRow(
                    server.title,
                    if (live) "${server.address} · connected" else server.address,
                    Lucide.Server,
                    divider = index > 0,
                    subtitleColor = if (live) colors.success else colors.mutedForeground,
                    onClick = { nav.server(server.id) },
                    onLongClick = {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        chosen = server
                    },
                )
            }
        }
    }
    chosen?.let { server ->
        Sheet({ chosen = null }) {
            Group {
                ListRow("Open a terminal", divider = false, onClick = {
                    chosen = null
                    nav.newTerminal(server.id)
                })
                ListRow("Edit", onClick = {
                    chosen = null
                    nav.editServer(server.id)
                })
            }
            ActionButton("Delete server", {
                chosen = null
                deleting = server
            }, kind = ButtonKind.Destructive)
        }
    }
    deleting?.let { server ->
        Confirm("Delete ${server.title}?", "Its saved key goes too.", "Delete", { deleting = null }) {
            Sessions.of(server.id).forEach { Sessions.close(it.key) }
            Net.forget(server.id)
            servers.remove(server.id)
        }
    }
}
