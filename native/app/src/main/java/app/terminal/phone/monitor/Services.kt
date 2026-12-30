package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.docker.CardRow
import app.terminal.phone.docker.Working
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.Chips
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import uniffi.terminal_core.MonitorService
import uniffi.terminal_core.MonitorServiceState
import uniffi.terminal_core.MonitorVerb

internal val MonitorServiceState.badge: Pair<String, Tone>
    get() = when (this) {
        MonitorServiceState.FAILED -> "Failed" to Tone.Bad
        MonitorServiceState.STARTING -> "Starting" to Tone.Warning
        MonitorServiceState.RUNNING -> "Running" to Tone.Good
        MonitorServiceState.FINISHED -> "Finished" to Tone.Neutral
        MonitorServiceState.STOPPED -> "Stopped" to Tone.Neutral
    }

/** The systemd services, the failed ones first. A tap opens what systemd says about one. */
@Composable
internal fun ServiceList(state: ServicesState, onOpen: (MonitorService) -> Unit, onRefresh: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var onlyFailed by rememberSaveable { mutableStateOf(false) }
    val services = state.services
    Column(Modifier.fillMaxSize()) {
        if (services is Services.Ready) {
            val failed = services.list.count { it.state == MonitorServiceState.FAILED }
            Column(Modifier.padding(horizontal = 16.dp)) {
                SearchBar(query, { query = it }, "Find a service")
                Chips(
                    listOf("all" to "All ${services.list.size}", "failed" to "Failed $failed"),
                    if (onlyFailed) "failed" else "all",
                    { onlyFailed = it == "failed" }
                )
            }
        }
        Refreshable((services as? Services.Ready)?.refreshing == true, onRefresh) {
            LazyColumn(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
                when (services) {
                    Services.Loading -> item(key = "loading") { Skeleton(6) }

                    is Services.Failed -> item(key = "failure") { Notice(services.why, retry = onRefresh) }

                    Services.None -> item(key = "none") {
                        Empty("No services here", "This server doesn’t run systemd, so there is nothing to start or stop.")
                    }

                    is Services.Ready -> ready(services, state.busy, query.trim(), onlyFailed, onOpen, onRefresh)
                }
            }
        }
    }
}

private fun LazyListScope.ready(
    services: Services.Ready,
    busy: Map<String, MonitorVerb>,
    query: String,
    onlyFailed: Boolean,
    onOpen: (MonitorService) -> Unit,
    onRefresh: () -> Unit
) {
    services.stale?.let { why -> item(key = "stale") { Notice(why, warning = true, retry = onRefresh) } }
    val shown = services.list.filter {
        (!onlyFailed || it.state == MonitorServiceState.FAILED) &&
            (it.name.contains(query, ignoreCase = true) || it.description.contains(query, ignoreCase = true))
    }
    if (shown.isEmpty()) {
        item(key = "empty") {
            when {
                query.isNotEmpty() -> Empty("Nothing matches", "Try another name.")
                onlyFailed -> Empty("No failed services", "Everything that systemd runs is working.")
                else -> Empty("No services")
            }
        }
    }
    val (failed, rest) = shown.partition { it.state == MonitorServiceState.FAILED }
    section("Failed", failed, busy, onOpen)
    section(if (failed.isEmpty()) null else "Others", rest, busy, onOpen)
    if (!services.root && shown.isNotEmpty()) {
        item(key = "sudo") {
            Box(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 12.dp)) {
                Text(
                    "Changing a system service needs sudo without a password.",
                    style = Type.small,
                    color = colors.mutedForeground
                )
            }
        }
    }
}

private fun LazyListScope.section(
    title: String?,
    services: List<MonitorService>,
    busy: Map<String, MonitorVerb>,
    onOpen: (MonitorService) -> Unit
) {
    if (services.isEmpty()) return
    if (title != null) {
        item(key = "title-$title") {
            Text(title, Modifier.padding(start = 4.dp, top = 12.dp, bottom = 8.dp), style = Type.label, color = colors.mutedForeground)
        }
    }
    services.forEachIndexed { index, service ->
        item(key = service.key) {
            CardRow(first = index == 0, last = index == services.lastIndex) {
                val (word, tone) = service.state.badge
                ListRow(
                    title = service.title,
                    subtitle = if (service.user) "Yours · ${service.description}" else service.description,
                    divider = false,
                    onClick = { onOpen(service) },
                    trailing = {
                        val verb = busy[service.key]
                        if (verb != null) Working(verb.working) else Badge(word, tone)
                    }
                )
            }
        }
    }
}
