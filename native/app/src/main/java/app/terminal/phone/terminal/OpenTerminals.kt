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
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.ports.OpenPort
import app.terminal.phone.servers.HostRule
import app.terminal.phone.servers.Mark
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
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
        Status.Over -> ending
    }
)

/** An open port with the host it belongs to. */
data class HostPort(val serverId: String, val host: String, val port: OpenPort)

/** How many panes are in sight at once with a few lines each. With more, each is down to its last line. */
private const val ROOMY = 3
private const val FEW_LINES = 3
private val LINE = 17.dp

/** The open terminals, one above the other like panes, each with the end of what is on its screen right now. */
@Composable
fun OpenTerminals(
    terminals: List<OpenTerminal>,
    peek: (key: String) -> Flow<List<AnnotatedString>>,
    onOpen: (key: String) -> Unit,
    onTools: (OpenTerminal) -> Unit,
    onClose: (OpenTerminal) -> Unit
) {
    val lines = if (terminals.size > ROOMY) 1 else FEW_LINES
    Column(Modifier.padding(bottom = 8.dp)) {
        for (terminal in terminals) {
            key(terminal.key) {
                val look = remember(terminal.key) { peek(terminal.key) }
                Pane(terminal, look, lines, { onOpen(terminal.key) }, { onTools(terminal) }, { onClose(terminal) })
            }
        }
    }
}

@Composable
private fun Pane(
    terminal: OpenTerminal,
    look: Flow<List<AnnotatedString>>,
    count: Int,
    onOpen: () -> Unit,
    onTools: () -> Unit,
    onClose: () -> Unit
) {
    val screen by look.collectAsStateWithLifecycle(emptyList())
    val over = terminal.status == Status.Over
    Column(
        Modifier.fillMaxWidth()
            .combinedClickable(onClickLabel = "Open terminal", onLongClick = onTools, onLongClickLabel = "Tools", onClick = onOpen)
            .padding(bottom = 6.dp)
    ) {
        Row(Modifier.padding(start = 20.dp, end = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            HostRule(terminal.mark, terminal.title, Modifier.weight(1f), faded = over)
            IconAction(Lucide.X, "Close ${terminal.title}", onClose, colors.mutedForeground)
        }
        if (terminal.note.isNotEmpty()) {
            Text(
                terminal.note,
                Modifier.padding(horizontal = 20.dp),
                style = Type.aside,
                color = if (over) colors.destructive else colors.warning,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 20.dp).morph(terminal.key).alpha(if (over) 0.45f else 1f).fadingEnd()
                    // Read out line by line it would bury the hosts below.
                    .clearAndSetSemantics {}
            ) { screen.takeLast(count).forEach { Line(it) } }
        }
    }
}

/** The letters keep their size whatever the person's text size is: this is a picture of a screen, not text to read. */
@Composable
private fun Line(text: AnnotatedString) {
    val size = with(LocalDensity.current) { 10.5.dp.toSp() }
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
            Modifier.padding(start = 20.dp, top = 18.dp, bottom = 4.dp),
            style = Type.label.copy(fontSize = 13.sp),
            color = colors.mutedForeground
        )
        for (open in ports) {
            Row(
                Modifier.fillMaxWidth().clickable(onClickLabel = "Open in the browser") { onBrowse(open) }.heightIn(min = 52.dp)
                    .padding(start = 20.dp, end = 6.dp),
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
                Text(open.port.address, style = Type.aside, color = colors.mutedForeground, maxLines = 1)
                IconAction(Lucide.X, "Stop port ${open.port.remote}", { onStop(open) }, colors.mutedForeground)
            }
        }
        HorizontalDivider(Modifier.padding(top = 8.dp), color = colors.border)
    }
}
