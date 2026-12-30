package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Sheet
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Play
import com.composables.icons.lucide.RotateCw
import com.composables.icons.lucide.Square
import com.composables.icons.lucide.Trash2
import uniffi.terminal_core.DockerAction

/** What can be done to every container of a project at once. */
@Composable
internal fun ProjectSheet(group: ContainerGroup, onDismiss: () -> Unit, onAct: (DockerAction) -> Unit) {
    fun act(action: DockerAction) {
        onDismiss()
        onAct(action)
    }
    Sheet(onDismiss, group.project, "${group.running} of ${group.members.size} running") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton("Start all", { act(DockerAction.START) }, Modifier.weight(1f), ButtonKind.Secondary, icon = Lucide.Play)
            ActionButton("Stop all", { act(DockerAction.STOP) }, Modifier.weight(1f), ButtonKind.Secondary, icon = Lucide.Square)
        }
        ActionButton(
            "Restart all",
            { act(DockerAction.RESTART) },
            Modifier.fillMaxWidth(),
            ButtonKind.Secondary,
            icon = Lucide.RotateCw
        )
        ActionButton(
            "Take down",
            { act(DockerAction.REMOVE) },
            Modifier.fillMaxWidth().padding(top = 12.dp),
            ButtonKind.Destructive,
            icon = Lucide.Trash2
        )
    }
}
