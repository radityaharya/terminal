package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Dot
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.ink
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
        Box(Modifier.weight(1f)) {
            Refreshable((services as? Services.Ready)?.refreshing == true, onRefresh) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 16.dp)) {
                    when (services) {
                        Services.Loading -> item(key = "loading") { Skeleton(6, Modifier.padding(horizontal = ROW_MARGIN)) }

                        is Services.Failed -> item(key = "failure") { Notice(services.why, retry = onRefresh) }

                        Services.None -> item(key = "none") {
                            Empty("No services here", "This server doesn’t run systemd, so there is nothing to start or stop.")
                        }

                        is Services.Ready -> ready(services, state.busy, query.trim(), onlyFailed, { onlyFailed = it }, onOpen, onRefresh)
                    }
                }
            }
        }
        if (services is Services.Ready) BottomBar { SearchBar(query, { query = it }, "service") }
    }
}

private fun LazyListScope.ready(
    services: Services.Ready,
    busy: Map<String, MonitorVerb>,
    query: String,
    onlyFailed: Boolean,
    onOnlyFailed: (Boolean) -> Unit,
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
                query.isNotEmpty() -> Empty("Nothing matches “$query”")
                onlyFailed -> Empty("No failed services", "Everything that systemd runs is working.")
                else -> Empty("No services")
            }
        }
    }
    val (failed, rest) = shown.partition { it.state == MonitorServiceState.FAILED }
    if (failed.isNotEmpty()) {
        item(key = "title-failed") {
            SectionTitle("${failed.size} failed", if (onlyFailed) "Show all" else "Show only these", onClick = {
                onOnlyFailed(!onlyFailed)
            })
        }
        rows(failed, busy, onOpen)
        if (rest.isNotEmpty()) item(key = "title-others") { SectionTitle("Others") }
    }
    rows(rest, busy, onOpen)
    if (!services.root && shown.isNotEmpty()) {
        item(key = "sudo") {
            Text(
                "Changing a system service needs sudo without a password.",
                Modifier.padding(horizontal = ROW_MARGIN, vertical = 12.dp),
                style = Type.small,
                color = colors.mutedForeground
            )
        }
    }
}

private fun LazyListScope.rows(services: List<MonitorService>, busy: Map<String, MonitorVerb>, onOpen: (MonitorService) -> Unit) =
    items(services, key = { it.key }) { service ->
        val (word, tone) = service.state.badge
        val working = busy[service.key]?.working
        ListRow(
            service.title,
            value = working ?: word.takeUnless { tone == Tone.Good } ?: if (service.user) "Yours" else null,
            subtitleColor = if (working ==
                null
            ) {
                tone.ink().takeUnless { tone == Tone.Good } ?: colors.mutedForeground
            } else {
                colors.mutedForeground
            },
            dot = Dot(tone.ink(), word),
            onClick = { onOpen(service) }
        )
    }
