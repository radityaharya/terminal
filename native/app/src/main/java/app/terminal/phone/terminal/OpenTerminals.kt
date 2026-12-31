package app.terminal.phone.terminal

import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.ports.OpenPort
import app.terminal.phone.servers.HostBadge
import app.terminal.phone.servers.Mark
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.edged
import app.terminal.phone.ui.fadingEnd
import app.terminal.phone.ui.morph
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.X
import kotlinx.coroutines.flow.Flow

/** A terminal as Home shows it. */
data class OpenTerminal(
    val key: String,
    val serverId: String,
    val title: String,
    val mark: Mark,
    val status: Status = Status.Connected,
    /** What the login last said, or why the terminal ended. */
    val note: String = ""
)

fun Session.asOpenTerminal() = OpenTerminal(
    key,
    server.id,
    title,
    mark,
    status,
    when (status) {
        Status.Connecting -> said.lastOrNull() ?: status.label

        Status.Connected -> ""

        Status.Over -> when (ending) {
            LOST -> "Tap to reconnect"

            LEFT -> "Tap to reopen"

            // The terminal says why.
            else -> "Tap to try again"
        }
    }
)

/** An open port with the host it belongs to. */
data class HostPort(val serverId: String, val host: String, val port: OpenPort)

/** How many terminals show a few lines each. With more, each is down to its last line. */
private const val ROOMY = 2
private const val FEW_LINES = 3
private val LINE = 19.dp

/** The open terminals in one card: the running ones with the end of what is on their screen right now, the others as a line. */
@Composable
fun OpenTerminals(
    terminals: List<OpenTerminal>,
    peek: (key: String) -> Flow<List<AnnotatedString>>,
    onOpen: (key: String) -> Unit,
    onReconnect: (key: String) -> Unit,
    onTools: (OpenTerminal) -> Unit,
    onClose: (OpenTerminal) -> Unit
) {
    val lines = if (terminals.count { it.status == Status.Connected } > ROOMY) 1 else FEW_LINES
    Column(Modifier.padding(horizontal = 12.dp).fillMaxWidth().edged()) {
        terminals.forEachIndexed { index, terminal ->
            key(terminal.key) {
                if (index > 0) HorizontalDivider(color = colors.border)
                val open = if (terminal.status == Status.Over) onReconnect else onOpen
                Column(
                    Modifier.fillMaxWidth().combinedClickable(
                        onClickLabel = if (terminal.status == Status.Over) "Reconnect" else "Open terminal",
                        onLongClick = { onTools(terminal) },
                        onLongClickLabel = "Tools",
                        onClick = { open(terminal.key) }
                    )
                ) {
                    Title(terminal) { onClose(terminal) }
                    if (terminal.status == Status.Connected) {
                        Screen(terminal.key, remember(terminal.key) { peek(terminal.key) }, lines)
                    }
                }
            }
        }
    }
}

@Composable
private fun Title(terminal: OpenTerminal, onClose: () -> Unit) {
    Row(Modifier.heightIn(min = 48.dp).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        HostBadge(terminal.mark)
        Text(
            terminal.title,
            Modifier.padding(start = 12.dp).widthIn(max = 180.dp),
            style = Type.strong,
            color = colors.foreground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            terminal.note,
            Modifier.weight(1f).padding(start = 12.dp),
            style = Type.small,
            color = if (terminal.status == Status.Over) colors.destructive else colors.mutedForeground,
            textAlign = TextAlign.End,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        IconAction(Lucide.X, "Close ${terminal.title}", onClose, colors.mutedForeground)
    }
}

@Composable
private fun Screen(key: String, look: Flow<List<AnnotatedString>>, count: Int) {
    val screen by look.collectAsStateWithLifecycle(emptyList())
    // What a machine says reads from the left in every language.
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp).morph(key).fadingEnd()
                // Read out line by line it would bury the hosts below.
                .clearAndSetSemantics {}
        ) { screen.takeLast(count).forEach { Line(it) } }
    }
}

/** The letters keep their size whatever the person's text size is: this is a picture of a screen, not text to read. */
@Composable
private fun Line(text: AnnotatedString) {
    val size = with(LocalDensity.current) { 12.5.dp.toSp() }
    Box(Modifier.height(LINE), contentAlignment = Alignment.CenterStart) {
        Text(
            text,
            style = Type.mono.copy(fontSize = size, lineHeight = size * 1.5f),
            color = colors.foreground,
            maxLines = 1,
            softWrap = false
        )
    }
}

/** The ports of servers that this phone can reach. Tapping one opens it in the browser. */
@Composable
fun OpenPorts(ports: List<HostPort>, onBrowse: (HostPort) -> Unit, onStop: (HostPort) -> Unit) {
    Column {
        Text(
            "Open ports",
            Modifier.padding(start = 24.dp, top = 20.dp, bottom = 4.dp),
            style = Type.label,
            color = colors.mutedForeground
        )
        for (open in ports) {
            Row(
                Modifier.fillMaxWidth().clickable(onClickLabel = "Open in the browser") { onBrowse(open) }.heightIn(min = 52.dp)
                    .padding(start = 24.dp, end = 10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    "${open.host}:${open.port.remote}",
                    Modifier.weight(1f),
                    colors.foreground,
                    style = Type.mono,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(open.port.address, style = Type.small, color = colors.mutedForeground, maxLines = 1)
                IconAction(Lucide.X, "Stop port ${open.port.remote}", { onStop(open) }, colors.mutedForeground)
            }
        }
    }
}
