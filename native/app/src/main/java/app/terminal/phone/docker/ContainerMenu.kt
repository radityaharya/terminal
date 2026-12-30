package app.terminal.phone.docker

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.vector.ImageVector
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Sheet
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Play
import com.composables.icons.lucide.RotateCw
import com.composables.icons.lucide.ScrollText
import com.composables.icons.lucide.Square
import com.composables.icons.lucide.SquareTerminal
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer

/** What is done most with a container, without opening it. While `busy`, nothing more can change it. */
@Composable
internal fun ContainerMenu(container: DockerContainer, busy: Boolean, calls: ContainerCalls, onDismiss: () -> Unit) {
    Sheet(onDismiss, container.label, shortImage(container.image)) {
        @Composable
        fun choice(icon: ImageVector, label: String, divider: Boolean = true, onClick: () -> Unit) {
            ListRow(label, icon = icon, divider = divider, trailing = {}, onClick = {
                onDismiss()
                onClick()
            })
        }
        Group {
            choice(Lucide.ScrollText, "Logs", divider = false) { calls.logs(container) }
            if (container.state == "running") choice(Lucide.SquareTerminal, "Shell") { calls.shell(container) }
            if (!busy && container.isRunning) {
                choice(Lucide.RotateCw, "Restart") { calls.act(container, DockerAction.RESTART) }
                choice(Lucide.Square, "Stop") { calls.act(container, DockerAction.STOP) }
            } else if (!busy) {
                choice(Lucide.Play, "Start") { calls.act(container, DockerAction.START) }
            }
        }
    }
}
