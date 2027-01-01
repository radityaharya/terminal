package app.terminal.phone.ports

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Dot
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.PromptProblem
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.TextAction
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.X

/** Ports that programs often listen on, each with who that usually is. */
private val COMMON = listOf(3000 to "Web apps", 5173 to "Vite", 8000 to "Python servers", 8080 to "Web servers")

@Composable
internal fun PortsContent(
    state: PortsState,
    onBack: () -> Unit = {},
    onOpen: (Int) -> Unit = {},
    onCopy: (OpenPort) -> Unit = {},
    onStop: (OpenPort) -> Unit = {},
    typed: String = ""
) {
    val haptics = LocalHapticFeedback.current
    val open = { remote: Int ->
        haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
        onOpen(remote)
    }
    val taken = state.open.map { it.remote }.toSet() + setOfNotNull(state.opening)
    val recent = state.recent.filterNot { it in taken }
    val common = COMMON.filterNot { it.first in taken || it.first in recent }
    Screen("Ports", onBack = onBack, subtitle = state.server, scroll = false) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 16.dp)) {
            state.problem?.let { item("problem") { Notice(it.message, retry = { open(it.port) }) } }
            if (state.open.isNotEmpty() || state.opening != null) {
                item("open") { SectionTitle("Open on this phone") }
                items(state.open, key = { "open-${it.remote}" }) { port -> OpenRow(port, open, onCopy, onStop) }
                state.opening?.let { item("opening") { ListRow("$it", value = "Opening…") } }
            }
            section("Opened before", recent.map { it to null }, open)
            // Nothing has been asked of the server about these, and the words say so.
            section("Usual ports, not checked", common, open)
        }
        BottomBar { PortPrompt(typed, state.opening == null, open) }
    }
}

private fun LazyListScope.section(title: String, ports: List<Pair<Int, String?>>, onOpen: (Int) -> Unit) {
    if (ports.isEmpty()) return
    item(title) { SectionTitle(title) }
    items(ports, key = { "$title-${it.first}" }) { (port, who) -> ListRow("$port", value = who, onClick = { onOpen(port) }) }
}

/** A tap shows it in the browser. */
@Composable
private fun OpenRow(port: OpenPort, onOpen: (Int) -> Unit, onCopy: (OpenPort) -> Unit, onStop: (OpenPort) -> Unit) {
    val haptics = LocalHapticFeedback.current
    ListRow(
        "${port.remote}",
        value = port.address,
        dot = Dot(colors.success, "Open"),
        onLongClickLabel = "Copy the address",
        onLongClick = { onCopy(port) },
        onClick = { onOpen(port.remote) },
        trailing = {
            IconAction(
                Lucide.X,
                "Close port ${port.remote}",
                {
                    haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                    onStop(port)
                },
                colors.mutedForeground
            )
        }
    )
}

@Composable
private fun PortPrompt(typed: String, ready: Boolean, onOpen: (Int) -> Unit) {
    var port by rememberSaveable { mutableStateOf(typed) }
    val number = port.toIntOrNull()?.takeIf { it in 1..65535 }
    if (port.isNotEmpty() && number == null) PromptProblem("A port is from 1 to 65535.")
    val go = {
        if (number != null && ready) {
            onOpen(number)
            port = ""
        }
    }
    SearchBar(
        port,
        { typing -> port = typing.filter { it.isDigit() }.take(5) },
        "port number",
        onGo = go,
        keyboard = KeyboardType.Number,
        trailing = { TextAction("Open", number != null && ready, go) }
    )
}
