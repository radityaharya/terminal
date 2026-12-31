package app.terminal.phone.terminal

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.Tool
import app.terminal.phone.servers.HostRow
import app.terminal.phone.servers.HostTitle
import app.terminal.phone.servers.Mark
import app.terminal.phone.servers.Saved
import app.terminal.phone.servers.asHost
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.bleed

private const val SEARCH_FROM = 6

/** What can be done from a terminal. */
@Composable
fun TerminalMenu(
    mark: Mark,
    title: String,
    detail: String,
    onDismiss: () -> Unit,
    onFind: () -> Unit,
    onTool: (Tool) -> Unit,
    onPaste: () -> Unit,
    onClose: () -> Unit
) {
    Sheet(onDismiss, header = { HostTitle(mark, title, detail) }) {
        Words(listOf(Word("Find", main = true, onClick = onFind)) + Tool.words(onTool))
        Words(listOf(Word("Paste", onClick = onPaste), Word("Close terminal", danger = true, onClick = onClose)), quiet = true)
    }
}

/** Where the next terminal goes: the same server first, any other below. */
@Composable
fun NewTerminalSheet(current: Saved, servers: List<Saved>, onDismiss: () -> Unit, onPick: (Saved) -> Unit) {
    var query by remember { mutableStateOf("") }
    val others = servers.filter { it.id != current.id && (it.title.contains(query, true) || it.address.contains(query, true)) }
    Sheet(onDismiss, "New terminal") {
        ActionButton("Another on ${current.title}", { onPick(current) }, Modifier.fillMaxWidth())
        if (servers.size > SEARCH_FROM) SearchBar(query, { query = it }, "Another host")
        LazyColumn(Modifier.heightIn(max = 380.dp)) {
            items(others, { it.id }) { server -> HostRow(server.asHost(), { onPick(server) }, Modifier.bleed(24.dp)) }
        }
    }
}
