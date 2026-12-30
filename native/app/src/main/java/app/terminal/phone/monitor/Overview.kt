package app.terminal.phone.monitor

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

/** How busy the server is now and over the last minutes: four numbers, then the particulars. */
@Composable
internal fun Overview(state: MonitorState.Ready, onRetry: () -> Unit) {
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        state.stale?.let { why -> item(key = "stale") { Notice(why, warning = true, retry = onRetry) } }
        val hot = state.sample.temperatures.filter { it.hot }
        if (hot.isNotEmpty()) item(key = "hot") { HotCard(hot) }
        item(key = "gauges") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (row in gauges(state).chunked(2)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (gauge in row) GaugeCard(gauge, Modifier.weight(1f))
                    }
                }
            }
        }
        item(key = "server") { ServerFacts(state.sample) }
        item(key = "cpu") { ProcessorCard(state.sample) }
        item(key = "memory") { MemoryCard(state.sample) }
        item(key = "disks") { DisksCard(state.sample) }
        item(key = "network") { NetworkCard(state.sample) }
        if (state.sample.temperatures.isNotEmpty()) item(key = "heat") { TemperatureCard(state.sample) }
    }
}

@Composable
private fun GaugeCard(gauge: Gauge, modifier: Modifier) {
    val edge = if (gauge.high) colors.warning else colors.border
    Column(
        modifier.clip(RoundedCornerShape(16.dp)).background(colors.card).border(1.dp, edge, RoundedCornerShape(16.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        Text(gauge.name, style = Type.label, color = colors.mutedForeground)
        // The mono font keeps each digit as wide as the next, so nothing shifts as they change.
        Text(
            gauge.value,
            Modifier.clearAndSetSemantics {},
            style = Type.mono.copy(fontSize = 26.sp, lineHeight = 34.sp),
            color = colors.foreground,
            maxLines = 1
        )
        Text(
            gauge.note,
            style = Type.tiny,
            color = if (gauge.high) colors.warning else colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.MiddleEllipsis
        )
        Chart(gauge.trend, gauge.description, if (gauge.high) colors.warning else colors.primary, gauge.top)
    }
}
