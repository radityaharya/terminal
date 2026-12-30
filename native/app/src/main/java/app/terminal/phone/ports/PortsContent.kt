package app.terminal.phone.ports

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.ExternalLink
import com.composables.icons.lucide.History
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Network

/** Ports that programs often listen on, each with who that usually is. */
private val COMMON = listOf(
    3000 to "Often a web app",
    5173 to "Often Vite",
    8000 to "Often a Python server",
    8080 to "Often a web server"
)

@Composable
internal fun PortsContent(
    state: PortsState,
    onBack: () -> Unit = {},
    onOpen: (Int) -> Unit = {},
    onCopy: (OpenPort) -> Unit = {},
    onStop: (OpenPort) -> Unit = {},
    typed: String = ""
) {
    var port by rememberSaveable { mutableStateOf(typed) }
    val number = port.toIntOrNull()?.takeIf { it in 1..65535 }
    val haptics = LocalHapticFeedback.current
    val open = { remote: Int ->
        haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
        onOpen(remote)
    }
    Screen(
        "Ports",
        onBack = onBack,
        subtitle = state.server,
        bottom = {
            Row(verticalAlignment = Alignment.Top) {
                Field(
                    port,
                    { typing -> port = typing.filter { it.isDigit() }.take(5) },
                    "Port on the host",
                    Modifier.weight(1f),
                    options = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Go),
                    hint = "Such as 3000",
                    problem = if (port.isNotEmpty() && number == null) "A port is from 1 to 65535." else null,
                    onDone = { number?.let(open) }
                )
                Spacer(Modifier.width(12.dp))
                ActionButton(
                    "Open",
                    { number?.let(open) },
                    // Level with the field, which is below its label.
                    Modifier.padding(top = 30.dp),
                    enabled = number != null && state.opening == null
                )
            }
        }
    ) {
        state.opening?.let { opening ->
            Card {
                Text("Opening port $opening…", style = Type.strong, color = colors.foreground)
                LinearProgressIndicator(Modifier.fillMaxWidth(), color = colors.foreground, trackColor = colors.muted)
            }
        }
        state.problem?.let { Notice(it.message, retry = { open(it.port) }) }
        if (state.open.isEmpty()) {
            Text(
                "Tap a port to see it in your browser. It stays open until you stop it.",
                Modifier.padding(horizontal = 4.dp),
                style = Type.small,
                color = colors.mutedForeground
            )
        }
        for (entry in state.open) OpenCard(entry, open, onCopy, onStop)
        val taken = state.open.map { it.remote }.toSet()
        val recent = state.recent.filterNot { it in taken }
        if (recent.isNotEmpty()) {
            Group("Opened before") {
                recent.forEachIndexed { index, remote ->
                    ListRow("Port $remote", icon = Lucide.History, divider = index > 0, onClick = { open(remote) })
                }
            }
        }
        val common = COMMON.filterNot { it.first in taken || it.first in recent }
        if (common.isNotEmpty()) Guesses(common, open)
    }
}

/** Ports worth trying. Nothing has been asked of the server about them, and the words say so. */
@Composable
private fun Guesses(ports: List<Pair<Int, String>>, onOpen: (Int) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.padding(start = 4.dp, top = 8.dp)) {
            Text("Try one of these", style = Type.label, color = colors.foreground)
            Text("Usual ports. The app hasn’t checked whether they are in use.", style = Type.small, color = colors.mutedForeground)
        }
        Group {
            ports.forEachIndexed { index, (remote, who) ->
                ListRow("Port $remote", who, Lucide.Network, divider = index > 0, onClick = { onOpen(remote) })
            }
        }
    }
}

@Composable
private fun OpenCard(port: OpenPort, onOpen: (Int) -> Unit, onCopy: (OpenPort) -> Unit, onStop: (OpenPort) -> Unit) {
    val haptics = LocalHapticFeedback.current
    Card {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Port ${port.remote}", style = Type.headline, color = colors.foreground)
                Text(
                    "http://${port.address}",
                    style = Type.mono,
                    color = colors.mutedForeground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            IconAction(Lucide.Copy, "Copy the address of port ${port.remote}", { onCopy(port) })
            Badge("Open", Tone.Good)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton("Open in browser", { onOpen(port.remote) }, Modifier.weight(1f), icon = Lucide.ExternalLink)
            ActionButton(
                "Stop",
                {
                    haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                    onStop(port)
                },
                kind = ButtonKind.Destructive
            )
        }
    }
}
