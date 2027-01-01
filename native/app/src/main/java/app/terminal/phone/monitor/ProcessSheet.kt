package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Fact
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import uniffi.terminal_core.MonitorProcess

/** One process in full, and the two ways to end it. Each asks first, naming it. */
@Composable
internal fun ProcessSheet(
    process: MonitorProcess,
    parent: String?,
    ended: Boolean,
    onDismiss: () -> Unit,
    onEnd: (MonitorProcess, force: Boolean) -> Unit
) {
    var asking by remember { mutableStateOf<Boolean?>(null) }
    val force = asking
    if (force != null) {
        ConfirmEnd(process, force, { asking = null }) {
            onDismiss()
            onEnd(process, force)
        }
        return
    }
    Sheet(onDismiss, process.title) {
        Column {
            Fact("Processor", percentOne(process.cpu))
            Fact("Memory", formatBytes(process.memory.toDouble()))
            Fact("PID", "${process.pid}")
            Fact("Started by", if (parent.isNullOrBlank()) "PID ${process.parent}" else "$parent, PID ${process.parent}")
        }
        when {
            ended -> Text("It has ended.", style = Type.small, color = colors.mutedForeground)

            process.canEnd -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ActionButton("End process", { asking = false }, Modifier.weight(1f))
                ActionButton("Force end", { asking = true }, Modifier.weight(1f), ButtonKind.Destructive)
            }

            else -> Text(
                "It can’t be ended from here. It belongs to another user, or this connection runs in it.",
                style = Type.small,
                color = colors.mutedForeground
            )
        }
    }
}

@Composable
internal fun ConfirmEnd(process: MonitorProcess, force: Boolean, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    Confirm(
        title = "${if (force) "Force end" else "End"} ${process.title}?",
        detail = if (force) {
            "PID ${process.pid} stops at once, without a chance to save. Unsaved work in it is lost."
        } else {
            "PID ${process.pid} is asked to stop, and may save and clean up first."
        },
        action = if (force) "Force end" else "End process",
        onDismiss = onDismiss,
        // Asking a process to stop is the ordinary way; only forcing it loses anything for certain.
        destructive = force,
        onConfirm = onConfirm
    )
}
