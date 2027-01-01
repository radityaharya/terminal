package app.terminal.phone.docker

import androidx.compose.runtime.Composable
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer

/** What is done most with a container, without opening it. While `busy`, nothing more can change it. */
@Composable
internal fun ContainerMenu(container: DockerContainer, busy: Boolean, calls: ContainerCalls, onDismiss: () -> Unit) {
    fun word(label: String, run: () -> Unit) = Word(label) {
        onDismiss()
        run()
    }
    Sheet(onDismiss, container.label, shortImage(container.image)) {
        Words(
            listOfNotNull(
                word("Logs") { calls.logs(container) },
                word("Shell") { calls.shell(container) }.takeIf { container.state == "running" }
            )
        )
        if (!busy) Words(changesTo(container).map { (label, action) -> word(label) { calls.act(container, action) } }, quiet = true)
    }
}

/** What can change it as it is now. */
internal fun changesTo(container: DockerContainer) = if (container.isRunning) {
    listOf("Restart" to DockerAction.RESTART, "Stop" to DockerAction.STOP)
} else {
    listOf("Start" to DockerAction.START)
}
