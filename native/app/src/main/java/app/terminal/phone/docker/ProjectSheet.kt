package app.terminal.phone.docker

import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import uniffi.terminal_core.DockerAction

/** What can be done to every container of a project at once. */
@Composable
internal fun ProjectSheet(group: ContainerGroup, onDismiss: () -> Unit, onFold: () -> Unit, onAct: (DockerAction) -> Unit) {
    fun word(label: String, danger: Boolean = false, run: () -> Unit) = Word(label, danger = danger) {
        onDismiss()
        run()
    }
    Sheet(onDismiss, group.project, "${group.running} of ${group.members.size} running") {
        Words(
            listOf(
                word("Start all") { onAct(DockerAction.START) },
                word("Stop all") { onAct(DockerAction.STOP) },
                word("Restart all") { onAct(DockerAction.RESTART) }
            )
        )
        Words(listOf(word("Fold", run = onFold), word("Take down", danger = true) { onAct(DockerAction.REMOVE) }), quiet = true)
    }
}
