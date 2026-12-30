package app.terminal.phone.monitor

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.MonitorProcess

/** A process the person has asked to end, until they confirm it. */
private class PendingEnd(val process: MonitorProcess, val force: Boolean)

/** The processes of the server, by CPU or by memory. Tapping one offers to end it. */
@Composable
fun ProcessesTab(connection: Connection, watch: Watch) {
    var sort by rememberSaveable { mutableStateOf("cpu") }
    var chosen by remember { mutableStateOf<MonitorProcess?>(null) }
    var pending by remember { mutableStateOf<PendingEnd?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val sample = watch.sample
    if (sample == null) {
        val failure = watch.error
        if (failure != null) {
            Column(Modifier.fillMaxWidth().padding(16.dp)) { Notice(failure) }
        } else {
            Loading("Reading the processes…")
        }
        return
    }
    val processes = if (sort ==
        "memory"
    ) {
        sample.processes.sortedByDescending { it.memory }
    } else {
        sample.processes.sortedByDescending { it.cpu }
    }

    Column(
        Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Segmented(listOf("cpu" to "By CPU", "memory" to "By memory"), sort) { sort = it }
        watch.error?.let { Notice(it, warning = true) }
        note?.let { Text(it, style = Type.small, color = colors.foreground) }
        LazyColumn(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(colors.card)
                .border(1.dp, colors.border, RoundedCornerShape(16.dp))
        ) {
            itemsIndexed(processes, key = { _, process -> "${process.pid}-${process.started}" }) { index, process ->
                ListRow(
                    title = process.name.ifBlank { "PID ${process.pid}" },
                    subtitle = "PID ${process.pid} · ${percentOne(process.cpu)} CPU · ${formatBytes(process.memory.toDouble())}",
                    divider = index > 0,
                    onClick = { chosen = process }
                )
            }
        }
    }

    chosen?.let { process ->
        Sheet(onDismiss = { chosen = null }) {
            Text(process.name.ifBlank { "PID ${process.pid}" }, style = Type.headline, color = colors.foreground)
            Text("PID ${process.pid} · started by PID ${process.parent}", style = Type.small, color = colors.mutedForeground)
            Text(
                "${percentOne(process.cpu)} CPU · ${formatBytes(process.memory.toDouble())} memory",
                style = Type.small,
                color = colors.mutedForeground
            )
            if (process.canEnd) {
                ActionButton("End process", {
                    pending = PendingEnd(process, force = false)
                    chosen = null
                }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
                ActionButton("Force end", {
                    pending = PendingEnd(process, force = true)
                    chosen = null
                }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
            } else {
                Text(
                    "It can’t be ended from here. It belongs to another user, or the connection to this server runs in it.",
                    style = Type.small,
                    color = colors.mutedForeground
                )
            }
        }
    }

    pending?.let { end ->
        val name = end.process.name.ifBlank { "PID ${end.process.pid}" }
        Confirm(
            title = if (end.force) "Force end $name?" else "End $name?",
            detail = if (end.force) {
                "It stops at once, without a chance to save or clean up. Unsaved work in it is lost."
            } else {
                "It is asked to stop, and it may save and clean up first."
            },
            action = if (end.force) "Force end" else "End process",
            onDismiss = { pending = null },
            onConfirm = {
                pending = null
                scope.launch {
                    note = try {
                        withContext(Dispatchers.IO) { connection.endProcess(end.process.pid, end.process.started, end.force) }
                        "Ended $name."
                    } catch (failed: Exception) {
                        failed.message ?: "Couldn’t end $name."
                    }
                }
            }
        )
    }
}
