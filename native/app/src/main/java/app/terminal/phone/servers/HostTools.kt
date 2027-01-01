package app.terminal.phone.servers

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.Tool
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.colors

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
    Sheet(actions.dismiss, header = { HostTitle(host.mark, host.title, host.address, then { actions.edit(host.id) }) }) {
        Words(
            listOf(Word("New terminal", main = true, onClick = then { actions.newTerminal(host.id) })) +
                Tool.words { then { actions.tool(host.id, it) }() }
        )
        if (tools.terminals.size > 1) {
            Words(tools.terminals.map { (key, title) -> Word(title, onClick = then { actions.terminal(key) }) }, quiet = true)
        }
        Words(
            listOfNotNull(
                Word("Duplicate", onClick = then { actions.duplicate(host.id) }),
                Word("Copy ssh", onClick = then { actions.copyCommand(host.id) }),
                Word("Forget login", onClick = then { actions.forgetPassword(host.id) }).takeIf { tools.remembersPassword },
                Word("Delete host", danger = true, onClick = then { actions.delete(host.id) })
            ),
            quiet = true
        )
    }
}

/** The top of a sheet about a host. */
@Composable
fun HostTitle(mark: Mark, title: String, detail: String, onEdit: (() -> Unit)? = null) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        HostBadge(mark, size = 40.dp, here = true)
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.headline, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(detail, style = Type.small, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (onEdit != null) {
            Box(Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = onEdit), contentAlignment = Alignment.Center) {
                Text("Edit", style = Type.label, color = colors.mutedForeground)
            }
        }
    }
}
