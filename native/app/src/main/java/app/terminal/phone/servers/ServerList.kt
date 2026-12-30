package app.terminal.phone.servers

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.sync.SyncState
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
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Monitor
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.SquareTerminal

/** The look the profile has on the computer. */
val Saved.sign: ImageVector get() = when (icon) {
    "terminal" -> Lucide.SquareTerminal
    "key" -> Lucide.KeyRound
    "monitor" -> Lucide.Monitor
    else -> Lucide.Server
}

val Saved.tint: Color? get() = runCatching { Color(android.graphics.Color.parseColor(color)) }.getOrNull()

@Composable
fun ServerList(servers: Servers, nav: Nav) {
    val graph = LocalGraph.current
    var query by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf<Saved?>(null) }
    var deleting by remember { mutableStateOf<Saved?>(null) }
    val haptics = LocalHapticFeedback.current
    Screen("Servers", actions = { IconAction(Lucide.Plus, "Add a server", { nav.editServer(null) }) }) {
        if (servers.all.isEmpty()) {
            Empty("No servers yet", "Add one, or bring them from your computer with sync.") {
                ActionButton("Add a server", { nav.editServer(null) }, Modifier.fillMaxWidth(), icon = Lucide.Plus)
                ActionButton("Set up sync", nav::sync, Modifier.fillMaxWidth(), ButtonKind.Secondary, icon = Lucide.RefreshCw)
            }
            return@Screen
        }
        if (servers.all.size > 5) Field(query, { query = it }, "Search", hint = "Name, address or group")
        val shown = servers.all.filter {
            query.isBlank() || it.title.contains(query, true) || it.address.contains(query, true) ||
                it.group.contains(query, true)
        }
        if (shown.isEmpty()) Empty("Nothing found")
        for ((group, members) in shown.groupBy { it.group }.toSortedMap()) {
            Group(group.ifBlank { null }) {
                members.forEachIndexed { index, server ->
                    val live = graph.connections.isOpen(server.id) || graph.sessions.of(server.id).isNotEmpty()
                    ListRow(
                        server.title,
                        if (live) "${server.address} · connected" else server.address,
                        server.sign,
                        divider = index > 0,
                        tile = true,
                        iconTint = server.tint ?: colors.foreground,
                        subtitleColor = if (live) colors.success else colors.mutedForeground,
                        onClick = { nav.server(server.id) },
                        onLongClick = {
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            chosen = server
                        },
                        trailing = {
                            IconAction(Lucide.SquareTerminal, "Open a terminal on ${server.title}", { nav.openTerminal(server.id) })
                        }
                    )
                }
            }
        }
    }
    chosen?.let { server ->
        Sheet({ chosen = null }, server.title, server.address) {
            Group {
                ListRow("New terminal", icon = Lucide.SquareTerminal, divider = false, onClick = {
                    chosen = null
                    nav.newTerminal(server.id)
                })
                ListRow("Edit", icon = Lucide.Pencil, onClick = {
                    chosen = null
                    nav.editServer(server.id)
                })
            }
            ActionButton("Delete server", {
                chosen = null
                deleting = server
            }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
        }
    }
    deleting?.let { server ->
        val detail = if (graph.sync.on) "It is deleted from your other devices as well." else "Keys stay on this phone."
        Confirm("Delete ${server.title}?", detail, "Delete", { deleting = null }) {
            graph.sessions.of(server.id).forEach { graph.sessions.close(it.key) }
            graph.connections.forget(server.id)
            graph.prompts.forget(server.id)
            servers.remove(server.id)
        }
    }
}
