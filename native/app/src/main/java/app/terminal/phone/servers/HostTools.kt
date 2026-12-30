package app.terminal.phone.servers

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Tile
import app.terminal.phone.ui.Tiles
import com.composables.icons.lucide.Activity
import com.composables.icons.lucide.Bot
import com.composables.icons.lucide.ClipboardCopy
import com.composables.icons.lucide.Container
import com.composables.icons.lucide.CopyPlus
import com.composables.icons.lucide.Eraser
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.Layers
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.SquareTerminal
import com.composables.icons.lucide.Trash2

/** What the tools sheet of a host is about. */
data class Tools(
    val host: Host,
    val remembersPassword: Boolean = false,
    /** The keys and titles of its terminals, listed when there is more than one to pick from. */
    val terminals: List<Pair<String, String>> = emptyList()
)

class ToolActions(
    val dismiss: () -> Unit = {},
    /** `name` is the last part of a tool's route, such as `files`. */
    val tool: (id: String, name: String) -> Unit = { _, _ -> },
    val terminal: (key: String) -> Unit = {},
    val newTerminal: (id: String) -> Unit = {},
    val edit: (id: String) -> Unit = {},
    val duplicate: (id: String) -> Unit = {},
    val copyCommand: (id: String) -> Unit = {},
    val forgetPassword: (id: String) -> Unit = {},
    val delete: (id: String) -> Unit = {}
)

@Composable
fun HostToolsSheet(tools: Tools, actions: ToolActions) {
    val host = tools.host
    val then = { run: () -> Unit ->
        {
            actions.dismiss()
            run()
        }
    }
    val tool = { name: String -> then { actions.tool(host.id, name) } }
    Sheet(actions.dismiss, host.title, host.address) {
        Tiles(
            listOf(
                Tile("New terminal", Lucide.SquareTerminal, then { actions.newTerminal(host.id) }),
                Tile("Files", Lucide.Folder, tool("files")),
                Tile("Docker", Lucide.Container, tool("docker")),
                Tile("Monitor", Lucide.Activity, tool("monitor")),
                Tile("Zellij", Lucide.Layers, tool("zellij")),
                Tile("Ports", Lucide.Network, tool("ports")),
                Tile("AI", Lucide.Sparkles, tool("ai")),
                Tile("OpenCode", Lucide.Bot, tool("opencode"))
            )
        )
        if (tools.terminals.size > 1) {
            Group("Open terminals") {
                tools.terminals.forEachIndexed { index, (key, title) ->
                    ListRow(title, icon = Lucide.SquareTerminal, divider = index > 0, onClick = then { actions.terminal(key) })
                }
            }
        }
        Group {
            ListRow("Edit", icon = Lucide.Pencil, divider = false, onClick = then { actions.edit(host.id) })
            // These act at once, so they have no arrow that promises another screen.
            ListRow("Duplicate", icon = Lucide.CopyPlus, onClick = then { actions.duplicate(host.id) }, trailing = {})
            ListRow("Copy ssh command", icon = Lucide.ClipboardCopy, onClick = then { actions.copyCommand(host.id) }, trailing = {})
            if (tools.remembersPassword) {
                val forget = then { actions.forgetPassword(host.id) }
                ListRow("Forget saved password", icon = Lucide.Eraser, onClick = forget, trailing = {})
            }
        }
        ActionButton("Delete host", then { actions.delete(host.id) }, Modifier.fillMaxWidth(), ButtonKind.Destructive, icon = Lucide.Trash2)
    }
}
