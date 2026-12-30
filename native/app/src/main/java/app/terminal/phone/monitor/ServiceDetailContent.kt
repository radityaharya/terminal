package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.docker.Working
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Play
import com.composables.icons.lucide.RotateCw
import com.composables.icons.lucide.Square
import com.composables.icons.lucide.SquareTerminal
import uniffi.terminal_core.MonitorServiceReport
import uniffi.terminal_core.MonitorServiceState
import uniffi.terminal_core.MonitorVerb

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
    "FragmentPath" to "File"
)

/** One service: how it is, its details and newest journal lines, with what changes it under the thumb. */
@Composable
internal fun ServiceDetailContent(
    server: String,
    detail: ServiceDetail,
    working: MonitorVerb?,
    onBack: () -> Unit,
    onAct: (MonitorVerb) -> Unit,
    onRefresh: () -> Unit,
    onTerminal: (MonitorVerb) -> Unit
) {
    Screen(
        detail.service.title,
        onBack = onBack,
        subtitle = server,
        actions = { IconAction(Lucide.RotateCw, "Refresh", onRefresh) },
        bottom = { Verbs(detail.state, working != null, onAct) }
    ) {
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val (word, tone) = detail.state.badge
                if (working != null) Working(working.working) else Badge(word, tone)
                Text(if (detail.service.user) "Your service" else "System service", style = Type.small, color = colors.mutedForeground)
            }
            Text(detail.service.description.ifBlank { "No description" }, style = Type.body, color = colors.foreground)
        }
        detail.note?.let { Notice(it) }
        detail.needsSudo?.let { verb ->
            ActionButton(
                "Open a terminal to ${verb.command} it",
                { onTerminal(verb) },
                Modifier.fillMaxWidth(),
                icon = Lucide.SquareTerminal
            )
        }
        detail.failure?.let { Notice(it, retry = onRefresh) }
        val report = detail.report
        if (report == null) {
            if (detail.failure == null) Loading("Reading the service…")
        } else {
            Details(report)
            Journal(report)
        }
    }
}

@Composable
private fun Verbs(state: MonitorServiceState, busy: Boolean, onAct: (MonitorVerb) -> Unit) {
    val runs = state == MonitorServiceState.RUNNING || state == MonitorServiceState.STARTING
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        val each = Modifier.weight(1f).heightIn(min = 56.dp)
        if (runs) {
            ActionButton("Restart", { onAct(MonitorVerb.RESTART) }, each, enabled = !busy, icon = Lucide.RotateCw)
            ActionButton("Stop", { onAct(MonitorVerb.STOP) }, each, ButtonKind.Destructive, enabled = !busy, icon = Lucide.Square)
        } else {
            ActionButton("Start", { onAct(MonitorVerb.START) }, each, enabled = !busy, icon = Lucide.Play)
            ActionButton("Restart", { onAct(MonitorVerb.RESTART) }, each, ButtonKind.Outline, enabled = !busy, icon = Lucide.RotateCw)
        }
    }
}

@Composable
private fun Details(report: MonitorServiceReport) {
    val values = report.details.associate { it.name to it.value }
    Card("Details") {
        for ((name, label) in DETAIL_LABELS) {
            val value = values[name].orEmpty()
            if (value.isBlank()) continue
            Detail(label, if (name == "MemoryCurrent") value.toULongOrNull()?.let { formatBytes(it.toDouble()) } ?: value else value)
        }
    }
}

/** A short value sits beside its label, a long one such as a path under it. */
@Composable
private fun Detail(label: String, value: String) {
    if (value.length > 24) {
        Column {
            Text(label, style = Type.small, color = colors.mutedForeground)
            Text(value, style = Type.small, color = colors.foreground)
        }
    } else {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(label, style = Type.small, color = colors.mutedForeground)
            Text(value, Modifier.weight(1f), style = Type.small, color = colors.foreground, textAlign = TextAlign.End)
        }
    }
}

@Composable
private fun Journal(report: MonitorServiceReport) {
    Card("Journal") {
        if (report.log.isEmpty()) {
            Text(
                if (report.denied) "Only an administrator can read this journal from here." else "Nothing in the journal yet.",
                style = Type.small,
                color = colors.mutedForeground
            )
        }
        val line = Type.mono.copy(fontSize = 12.sp, lineHeight = 18.sp, textDirection = TextDirection.Ltr)
        for (text in report.log) Text(text, style = line, color = colors.foreground)
    }
}
