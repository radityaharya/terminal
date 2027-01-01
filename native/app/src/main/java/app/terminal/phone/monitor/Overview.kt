package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.listPadding

/** How busy the server is now and over the last minutes, then the particulars. */
@Composable
internal fun Overview(state: MonitorState.Ready, onRetry: () -> Unit) {
    val sample = state.sample
    LazyColumn(Modifier.fillMaxSize(), contentPadding = listPadding()) {
        state.stale?.let { why -> item(key = "stale") { Notice(why, warning = true, retry = onRetry) } }
        val hot = sample.temperatures.filter { it.hot }
        if (hot.isNotEmpty()) {
            item(key = "hot") {
                Notice("Running hot. " + hot.joinToString(" ") { "${it.name} is at ${degrees(it.celsius)}." }, warning = true)
            }
        }
        items(gauges(state)) { Level(it) }
        item(key = "disks") { Disks(sample) }
        if (sample.coreShares.isNotEmpty()) item(key = "cores") { Cores(sample.coreShares) }
        item(key = "memory") { Memory(sample) }
        if (sample.cards.isNotEmpty()) item(key = "network") { Cards(sample) }
        if (sample.temperatures.isNotEmpty()) item(key = "heat") { Temperatures(sample) }
        item(key = "server") { Server(sample) }
    }
}

/** One number, large, over how it went in the last minutes. */
@Composable
private fun Level(gauge: Gauge) {
    val said = "${gauge.value}. ${gauge.about}, ${gauge.description}"
    Column(
        Modifier.fillMaxWidth().padding(horizontal = ROW_MARGIN, vertical = 12.dp).clearAndSetSemantics { contentDescription = said },
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            // Each digit is as wide as the next, so that nothing shifts as they change.
            Text(
                gauge.value,
                Modifier.alignByBaseline(),
                colors.foreground,
                style = Type.title.copy(fontFeatureSettings = "tnum"),
                maxLines = 1
            )
            Text(
                gauge.about,
                Modifier.weight(1f).alignByBaseline(),
                style = Type.small,
                color = if (gauge.high) colors.warning else colors.mutedForeground,
                textAlign = TextAlign.End,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
        }
        Chart(gauge.trend, if (gauge.high) colors.warning else colors.input, gauge.top)
    }
}
