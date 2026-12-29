package app.terminal.phone.monitor

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.terminal.phone.Nav
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.MonitorActed
import uniffi.terminal_core.MonitorService
import uniffi.terminal_core.MonitorServiceReport
import uniffi.terminal_core.MonitorServiceState
import uniffi.terminal_core.MonitorServices
import uniffi.terminal_core.MonitorVerb

/** The systemd services: the failed ones, or all of them. Tapping one opens what systemd says about it. */
@Composable
fun ServicesTab(connection: Connection, server: Saved, nav: Nav) {
    var all by rememberSaveable { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    var loaded by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var found by remember { mutableStateOf<MonitorServices?>(null) }
    var chosen by remember { mutableStateOf<MonitorService?>(null) }
    LaunchedEffect(connection, all, attempt) {
        loaded = false
        failure = null
        try {
            found = withContext(Dispatchers.IO) { connection.systemServices(all) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (broken: Exception) {
            failure = broken.message ?: "Couldn’t read the services."
        }
        loaded = true
    }

    val open = chosen
    BackHandler(enabled = open != null) { chosen = null }
    if (open != null) {
        ServiceDetail(connection, server, nav, open) { chosen = null }
        return
    }

    Column(
        Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Segmented(listOf("failed" to "Failed", "all" to "All"), if (all) "all" else "failed") { all = it == "all" }
        val list = found
        val problem = failure
        when {
            problem != null -> Notice(problem, retry = { attempt++ })
            !loaded -> Loading("Reading the services…")
            list == null -> Empty("No services here", "This server doesn’t run systemd, so there is nothing to start or stop.")
            list.services.isEmpty() -> Empty(
                if (all) "No services" else "No failed services",
                "Everything that systemd runs is working.",
            )
            else -> {
                if (!list.root) {
                    Text(
                        "Changing a system service asks for sudo without a password, so it may not be possible from here.",
                        style = Type.small,
                        color = colors.mutedForeground,
                    )
                }
                LazyColumn(
                    Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(colors.card)
                        .border(1.dp, colors.border, RoundedCornerShape(16.dp)),
                ) {
                    itemsIndexed(list.services, key = { _, service -> "${service.user}-${service.name}" }) { index, service ->
                        ListRow(
                            title = service.name,
                            subtitle = if (service.user) "Yours · ${service.description}" else service.description,
                            divider = index > 0,
                            onClick = { chosen = service },
                            trailing = { Text(stateLabel(service.state), style = Type.label, color = stateColor(service.state)) },
                        )
                    }
                }
            }
        }
    }
}

/** One service: what it is, how it is, its details and its newest journal lines, and start, restart or stop. */
@Composable
private fun ServiceDetail(connection: Connection, server: Saved, nav: Nav, service: MonitorService, onBack: () -> Unit) {
    var attempt by remember(service.name, service.user) { mutableIntStateOf(0) }
    var report by remember(service.name, service.user) { mutableStateOf<MonitorServiceReport?>(null) }
    var failure by remember(service.name, service.user) { mutableStateOf<String?>(null) }
    var asked by remember(service.name, service.user) { mutableStateOf<MonitorVerb?>(null) }
    var needsSudo by remember(service.name, service.user) { mutableStateOf<MonitorVerb?>(null) }
    var note by remember(service.name, service.user) { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(service.name, service.user, attempt) {
        failure = null
        try {
            report = withContext(Dispatchers.IO) { connection.serviceReport(service.name, service.user) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (broken: Exception) {
            failure = broken.message ?: "Couldn’t read this service."
        }
    }

    val shown = report
    val current = shown?.state ?: service.state
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Card(service.name) {
            Text(service.description.ifBlank { "No description" }, style = Type.body, color = colors.mutedForeground)
            Text(
                "${stateLabel(current)} · ${if (service.user) "your service" else "system service"}",
                style = Type.label,
                color = stateColor(current),
            )
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton("Start", { asked = MonitorVerb.START }, Modifier.weight(1f), ButtonKind.Secondary)
            ActionButton("Restart", { asked = MonitorVerb.RESTART }, Modifier.weight(1f), ButtonKind.Secondary)
            ActionButton("Stop", { asked = MonitorVerb.STOP }, Modifier.weight(1f), ButtonKind.Destructive)
        }
        note?.let { Text(it, style = Type.small, color = colors.foreground) }
        needsSudo?.let { verb ->
            ActionButton(
                "Open a terminal to ${verbCommand(verb)} it",
                { nav.newTerminal(server.id, "sudo systemctl ${verbCommand(verb)} '${service.name}'", service.name) },
                Modifier.fillMaxWidth(),
                ButtonKind.Outline,
            )
        }
        failure?.let { Notice(it, retry = { attempt++ }) }
        if (shown == null && failure == null) Loading("Reading the service…")

        shown?.let { report ->
            Card("Details") {
                report.details.filter { it.value.isNotBlank() && it.name in DETAIL_LABELS }.forEach { detail ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(DETAIL_LABELS.getValue(detail.name), style = Type.small, color = colors.mutedForeground)
                        Text(detailValue(detail.name, detail.value), style = Type.small, color = colors.foreground)
                    }
                }
            }
        }

        Card("Journal") {
            Text("The newest lines, oldest first.", style = Type.small, color = colors.mutedForeground)
            ActionButton("Refresh", { attempt++ }, Modifier.fillMaxWidth(), ButtonKind.Outline)
            shown?.let { report ->
                if (report.log.isEmpty()) {
                    Text(
                        if (report.denied) "Only an administrator can read this journal from here." else "Nothing in the journal yet.",
                        style = Type.small,
                        color = colors.mutedForeground,
                    )
                }
                report.log.forEach { line -> Text(line, style = Type.mono, color = colors.mutedForeground) }
            }
        }
        ActionButton("Back to the list", onBack, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }

    asked?.let { verb ->
        Confirm(
            title = "${verbWord(verb)} ${service.name}?",
            detail = when (verb) {
                MonitorVerb.START -> "It starts and runs until it is stopped."
                MonitorVerb.RESTART -> "It stops and starts again, so it is down for a moment."
                MonitorVerb.STOP -> "It stops, and what it serves stops with it until it is started again."
            },
            action = verbWord(verb),
            destructive = verb == MonitorVerb.STOP,
            onDismiss = { asked = null },
            onConfirm = {
                asked = null
                needsSudo = null
                note = null
                scope.launch {
                    try {
                        when (val acted = withContext(Dispatchers.IO) { connection.serviceAct(service.name, service.user, verb) }) {
                            is MonitorActed.Done -> {
                                note = "${verbDone(verb)} ${service.name}."
                                attempt++
                            }
                            is MonitorActed.NeedsSudo -> {
                                needsSudo = verb
                                note = "This needs sudo with a password, which can’t be given here."
                            }
                            is MonitorActed.Failed -> note = acted.said.ifBlank { "systemd couldn’t ${verbCommand(verb)} ${service.name}." }
                        }
                    } catch (failed: Exception) {
                        note = failed.message ?: "It may or may not have been done. Check the service again."
                    }
                }
            },
        )
    }
}

/** The labels of the details that are shown, in the order they are shown. */
private val DETAIL_LABELS = mapOf(
    "ActiveState" to "Active",
    "SubState" to "Sub state",
    "UnitFileState" to "Starts at boot",
    "MainPID" to "Main process",
    "MemoryCurrent" to "Memory",
    "NRestarts" to "Restarts",
    "StateChangeTimestamp" to "Since",
    "Result" to "Result",
    "FragmentPath" to "File",
)

private fun detailValue(name: String, value: String): String =
    if (name == "MemoryCurrent") value.toULongOrNull()?.let { formatBytes(it.toDouble()) } ?: value else value

private fun stateLabel(state: MonitorServiceState): String = when (state) {
    MonitorServiceState.FAILED -> "Failed"
    MonitorServiceState.STARTING -> "Starting"
    MonitorServiceState.RUNNING -> "Running"
    MonitorServiceState.FINISHED -> "Finished"
    MonitorServiceState.STOPPED -> "Stopped"
}

@Composable
private fun stateColor(state: MonitorServiceState): Color = when (state) {
    MonitorServiceState.FAILED -> colors.destructive
    MonitorServiceState.STARTING -> colors.warning
    MonitorServiceState.RUNNING -> colors.success
    MonitorServiceState.FINISHED, MonitorServiceState.STOPPED -> colors.mutedForeground
}

private fun verbWord(verb: MonitorVerb): String = when (verb) {
    MonitorVerb.START -> "Start"
    MonitorVerb.RESTART -> "Restart"
    MonitorVerb.STOP -> "Stop"
}

private fun verbDone(verb: MonitorVerb): String = when (verb) {
    MonitorVerb.START -> "Started"
    MonitorVerb.RESTART -> "Restarted"
    MonitorVerb.STOP -> "Stopped"
}

private fun verbCommand(verb: MonitorVerb): String = when (verb) {
    MonitorVerb.START -> "start"
    MonitorVerb.RESTART -> "restart"
    MonitorVerb.STOP -> "stop"
}
