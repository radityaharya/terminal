package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.Tool
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.QuietAction
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Tile
import app.terminal.phone.ui.Tiles
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.inkOn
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
    val tool: (id: String, tool: Tool) -> Unit = { _, _ -> },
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
    Sheet(actions.dismiss, header = { HostTitle(host.mark, host.title, host.address) }) {
        ActionButton(
            if (host.link == Link.Connected) "New terminal" else "Open terminal",
            then { actions.newTerminal(host.id) },
            Modifier.fillMaxWidth().heightIn(min = 56.dp),
            icon = Lucide.SquareTerminal,
            tint = host.mark.fill()
        )
        if (tools.terminals.size > 1) {
            Group("Open terminals") {
                tools.terminals.forEachIndexed { index, (key, title) ->
                    ListRow(title, icon = Lucide.SquareTerminal, divider = index > 0, onClick = then { actions.terminal(key) })
                }
            }
        }
        Tiles(
            Tool.tiles { tool -> then { actions.tool(host.id, tool) }() } + listOfNotNull(
                Tile("Edit", Lucide.Pencil, then { actions.edit(host.id) }),
                Tile("Duplicate", Lucide.CopyPlus, then { actions.duplicate(host.id) }),
                Tile("Copy ssh", Lucide.ClipboardCopy, then { actions.copyCommand(host.id) }),
                Tile("Forget login", Lucide.Eraser, then { actions.forgetPassword(host.id) }).takeIf { tools.remembersPassword }
            )
        )
        QuietAction("Delete host", then { actions.delete(host.id) }, colors.destructive)
    }
}

/** The top of a sheet about a host. */
@Composable
fun HostTitle(mark: Mark, title: String, detail: String) {
    Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        HostRule(mark, title, style = Type.name.copy(fontSize = 22.sp, lineHeight = 28.sp))
        Text(
            detail,
            style = Type.mono.copy(fontSize = 13.sp),
            color = colors.mutedForeground,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
    }
}
