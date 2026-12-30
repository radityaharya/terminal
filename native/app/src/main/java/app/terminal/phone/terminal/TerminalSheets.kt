package app.terminal.phone.terminal

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Tile
import app.terminal.phone.ui.Tiles
import com.composables.icons.lucide.Activity
import com.composables.icons.lucide.Bot
import com.composables.icons.lucide.Container
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.Layers
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.SquareTerminal

private const val SEARCH_FROM = 6

/** What can be done from a terminal. `onTool` gets the name of a feature, as [app.terminal.phone.Nav.feature] takes it. */
@Composable
fun TerminalMenu(title: String, detail: String, onDismiss: () -> Unit, onFind: () -> Unit, onTool: (String) -> Unit, onClose: () -> Unit) {
    fun tool(label: String, icon: ImageVector, name: String) = Tile(label, icon) { onTool(name) }
    Sheet(onDismiss, title, detail) {
        Tiles(
            listOf(
                Tile("Find", Lucide.Search, onFind),
                tool("Files", Lucide.Folder, "files"),
                tool("AI", Lucide.Sparkles, "ai"),
                tool("Monitor", Lucide.Activity, "monitor"),
                tool("Docker", Lucide.Container, "docker"),
                tool("Ports", Lucide.Network, "ports"),
                tool("Zellij", Lucide.Layers, "zellij"),
                tool("OpenCode", Lucide.Bot, "opencode")
            )
        )
        ActionButton("Close this terminal", onClose, Modifier.fillMaxWidth(), ButtonKind.Destructive)
    }
}

/** Where the next terminal goes: the same server first, any other below. */
@Composable
fun NewTerminalSheet(current: Saved, servers: List<Saved>, onDismiss: () -> Unit, onPick: (Saved) -> Unit) {
    var query by remember { mutableStateOf("") }
    val others = servers.filter { it.id != current.id && (it.title.contains(query, true) || it.address.contains(query, true)) }
    Sheet(onDismiss, "New terminal") {
        ActionButton("Another on ${current.title}", { onPick(current) }, Modifier.fillMaxWidth(), icon = Lucide.SquareTerminal)
        if (servers.size > SEARCH_FROM) SearchBar(query, { query = it }, "Another host")
        if (others.isNotEmpty()) {
            Group {
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    itemsIndexed(others, { _, server -> server.id }) { index, server ->
                        ListRow(server.title, server.address, Lucide.Server, divider = index > 0, tile = true, onClick = { onPick(server) })
                    }
                }
            }
        }
    }
}
