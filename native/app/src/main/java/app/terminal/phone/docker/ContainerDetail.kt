package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Fact
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Standing
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.colors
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
    Screen(container.label, onBack = calls.back, subtitle = server, bottom = { Actions(container, calls) }) {
        changing.failed?.takeIf { container.id in it.first.keys }?.let { (change, why) ->
            Notice(change.failure(why), retry = { calls.retryChange(change) })
        }
        val (word, tone) = container.badge
        Standing(
            working ?: word,
            container.since.removePrefix("Stopped "),
            if (tone == Tone.Bad &&
                working == null
            ) {
                colors.destructive
            } else {
                colors.foreground
            }
        )
        // Nothing more can change it while something does.
        if (working == null) {
            Words(changesTo(container).map { (label, action) -> Word(label) { calls.act(action) } } + remove(container, calls))
        }
        Column {
            Fact("Image", container.image)
            Fact("Name", container.name)
            container.project?.let { Fact("Project", it) }
            joined?.takeIf { it.id == container.id }?.let {
                if (it.volumes.isNotEmpty()) Fact("Volumes", it.volumes.joinToString("\n"))
                if (it.networks.isNotEmpty()) Fact("Networks", it.networks.joinToString("\n"))
            }
        }
        Ports(ports(container.ports), container.isRunning, calls.openPort)
    }
}

/** Docker removes only what is stopped. */
private fun remove(container: DockerContainer, calls: DetailCalls) =
    if (container.isRunning) emptyList() else listOf(Word("Remove", danger = true) { calls.act(DockerAction.REMOVE) })

@Composable
private fun Actions(container: DockerContainer, calls: DetailCalls) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ActionButton("Logs", calls.logs, Modifier.weight(1f))
        if (container.state == "running") ActionButton("Shell", calls.shell, Modifier.weight(1f), ButtonKind.Outline)
    }
}

/** Its ports. A tap opens one that the server publishes in this phone's browser. */
@Composable
private fun Ports(ports: List<Port>, running: Boolean, onOpen: (Int) -> Unit) {
    if (ports.isEmpty()) return
    Group("Ports") {
        for (port in ports) {
            val open = port.published?.takeIf { running && port.canOpen }
            ListRow(
                port.text,
                value = when {
                    open != null -> "Open in browser"
                    port.published == null -> "Not published"
                    else -> null
                },
                onClick = open?.let { { onOpen(it) } }
            )
        }
    }
}
