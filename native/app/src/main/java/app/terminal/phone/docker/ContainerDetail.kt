package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Play
import com.composables.icons.lucide.RotateCw
import com.composables.icons.lucide.ScrollText
import com.composables.icons.lucide.Square
import com.composables.icons.lucide.SquareTerminal
import com.composables.icons.lucide.Trash2
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer

internal class DetailCalls(
    val back: () -> Unit,
    val logs: () -> Unit,
    val shell: () -> Unit,
    val act: (DockerAction) -> Unit,
    val openPort: (Int) -> Unit,
    val retryChange: (Change) -> Unit
)

/** One container, with what is done most under the thumb. `container` is null once it is gone. */
@Composable
internal fun ContainerDetail(server: String, container: DockerContainer?, joined: Joined?, changing: Changing, calls: DetailCalls) {
    if (container == null) {
        Screen("Container", onBack = calls.back, subtitle = server) { Empty("It is gone", "Docker no longer has this container.") }
        return
    }
    val working = changing.busy[container.id]
    Screen(container.label, onBack = calls.back, subtitle = server, bottom = { Actions(container, working != null, calls) }) {
        changing.failed?.takeIf { container.id in it.first.keys }?.let { (change, why) ->
            Notice(change.failure(why), retry = { calls.retryChange(change) })
        }
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (working != null) Working(working) else container.badge.let { (word, tone) -> Badge(word, tone) }
                Text(container.since, Modifier.weight(1f), style = Type.small, color = colors.mutedForeground)
            }
            Fact("Image", container.image)
            Fact("Name", container.name)
            container.project?.let { Fact("Project", it) }
        }
        Ports(ports(container.ports), container.isRunning, calls.openPort)
        joined?.takeIf { it.id == container.id }?.let {
            Names("Volumes", it.volumes)
            Names("Networks", it.networks)
        }
        // Offered only once it can be done.
        if (container.isRunning) {
            Text("You can remove it once it is stopped.", Modifier.padding(top = 4.dp), style = Type.small, color = colors.mutedForeground)
        } else if (working == null) {
            ActionButton(
                "Remove container",
                { calls.act(DockerAction.REMOVE) },
                Modifier.fillMaxWidth().padding(top = 12.dp),
                ButtonKind.Destructive,
                icon = Lucide.Trash2
            )
        }
    }
}

/** Logs and Shell first, then what changes the container. */
@Composable
private fun Actions(container: DockerContainer, busy: Boolean, calls: DetailCalls) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ActionButton("Logs", calls.logs, Modifier.weight(1f).heightIn(min = 56.dp), icon = Lucide.ScrollText)
        if (container.state == "running") {
            ActionButton(
                "Shell",
                calls.shell,
                Modifier.weight(1f).heightIn(min = 56.dp),
                ButtonKind.Secondary,
                icon = Lucide.SquareTerminal
            )
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (container.isRunning) {
            ActionButton(
                "Restart",
                { calls.act(DockerAction.RESTART) },
                Modifier.weight(1f),
                ButtonKind.Outline,
                enabled = !busy,
                icon = Lucide.RotateCw
            )
            ActionButton(
                "Stop",
                { calls.act(DockerAction.STOP) },
                Modifier.weight(1f),
                ButtonKind.Outline,
                enabled = !busy,
                icon = Lucide.Square
            )
        } else {
            ActionButton(
                "Start",
                { calls.act(DockerAction.START) },
                Modifier.weight(1f),
                ButtonKind.Outline,
                enabled = !busy,
                icon = Lucide.Play
            )
        }
    }
}

@Composable
private fun Fact(label: String, value: String) {
    Column {
        Text(label, style = Type.tiny, color = colors.mutedForeground)
        Text(value, style = Type.mono, color = colors.foreground)
    }
}

@Composable
private fun Ports(ports: List<Port>, running: Boolean, onOpen: (Int) -> Unit) {
    if (ports.isEmpty()) return
    Group("Ports") {
        ports.forEachIndexed { index, port ->
            val open = port.published?.takeIf { running && port.canOpen }
            ListRow(
                title = port.text,
                subtitle = when {
                    port.published == null -> "Not published on the server"
                    open != null -> "Opens in this phone’s browser"
                    else -> null
                },
                divider = index > 0,
                trailing = {
                    if (open != null) ActionButton("Open", { onOpen(open) }, kind = ButtonKind.Outline)
                }
            )
        }
    }
}

@Composable
private fun Names(title: String, names: List<String>) {
    if (names.isEmpty()) return
    Group(title) { names.forEachIndexed { index, name -> ListRow(title = name, divider = index > 0) } }
}
