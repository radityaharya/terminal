package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Fact
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Standing
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.RotateCw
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
        val (word, tone) = detail.state.badge
        Standing(
            working?.working ?: word,
            detail.service.description.ifBlank { if (detail.service.user) "Your service" else "System service" },
            if (tone == Tone.Bad && working == null) colors.destructive else colors.foreground
        )
        detail.note?.let { Notice(it) }
        detail.needsSudo?.let { verb ->
            ActionButton(
                "Open a terminal to ${verb.command} it",
                { onTerminal(verb) },
                Modifier.fillMaxWidth()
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
        val each = Modifier.weight(1f).heightIn(min = 52.dp)
        if (runs) {
            ActionButton("Restart", { onAct(MonitorVerb.RESTART) }, each, enabled = !busy)
            ActionButton("Stop", { onAct(MonitorVerb.STOP) }, each, ButtonKind.Destructive, enabled = !busy)
        } else {
            ActionButton("Start", { onAct(MonitorVerb.START) }, each, enabled = !busy)
            ActionButton("Restart", { onAct(MonitorVerb.RESTART) }, each, ButtonKind.Outline, enabled = !busy)
        }
    }
}

@Composable
private fun Details(report: MonitorServiceReport) {
    val values = report.details.associate { it.name to it.value }
    Column {
        SectionLine("Details")
        for ((name, label) in DETAIL_LABELS) {
            val value = values[name].orEmpty()
            if (value.isBlank()) continue
            Fact(label, if (name == "MemoryCurrent") value.toULongOrNull()?.let { formatBytes(it.toDouble()) } ?: value else value)
        }
    }
}

@Composable
private fun SectionLine(title: String) =
    Text(title, Modifier.padding(top = 8.dp, bottom = 4.dp).semantics { heading() }, style = Type.label, color = colors.mutedForeground)

@Composable
private fun Journal(report: MonitorServiceReport) {
    Column {
        SectionLine("Journal")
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
