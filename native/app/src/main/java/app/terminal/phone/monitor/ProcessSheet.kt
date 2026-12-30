package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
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
    Sheet(onDismiss) {
        SelectionContainer {
            Text(process.title, Modifier.padding(horizontal = 4.dp), style = Type.headline, color = colors.foreground)
        }
        val startedBy = if (parent.isNullOrBlank()) "PID ${process.parent}" else "$parent (PID ${process.parent})"
        Text(
            "PID ${process.pid} · started by $startedBy",
            Modifier.padding(horizontal = 4.dp),
            style = Type.small,
            color = colors.mutedForeground
        )
        Text(
            "${percentOne(process.cpu)} CPU · ${formatBytes(process.memory.toDouble())} memory",
            Modifier.padding(horizontal = 4.dp),
            style = Type.mono,
            color = colors.foreground
        )
        when {
            ended -> Text("It has ended.", Modifier.padding(horizontal = 4.dp), style = Type.small, color = colors.mutedForeground)

            process.canEnd -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ActionButton("End process", { asking = false }, Modifier.weight(1f))
                ActionButton("Force end", { asking = true }, Modifier.weight(1f), ButtonKind.Destructive)
            }

            else -> Text(
                "It can’t be ended from here. It belongs to another user, or this connection runs in it.",
                Modifier.fillMaxWidth().padding(horizontal = 4.dp),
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
