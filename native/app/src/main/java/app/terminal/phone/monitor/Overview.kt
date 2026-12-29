package app.terminal.phone.monitor

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import uniffi.terminal_core.MonitorSample
import kotlin.math.roundToInt

/** How busy the server is now, and how it has been over the last minutes. */
@Composable
fun OverviewTab(watch: Watch) {
    val sample = watch.sample
    if (sample == null) {
        val failure = watch.error
        if (failure != null) {
            Column(Modifier.fillMaxWidth().padding(16.dp)) { Notice(failure) }
        } else {
            Loading("Reading the server…")
        }
        return
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        watch.error?.let { failure -> item { Notice(failure, warning = true) } }
        item { ProcessorCard(sample, watch.cpu) }
        item { MemoryCard(sample, watch.memory) }
        item { NetworkCard(sample, watch.network) }
        item { DiskCard(sample, watch.disk) }
        if (sample.temperatures.isNotEmpty()) item { TemperatureCard(sample) }
    }
}

@Composable
private fun ProcessorCard(sample: MonitorSample, history: History) {
    Card("Processor") {
        Text(percent(sample.cpu), style = Type.title, color = colors.foreground)
        Graph(history.points, top = 100.0)
        if (sample.coreShares.isNotEmpty()) CoreBars(sample.coreShares)
        Text(
            "${sample.cores} cores · up ${sample.uptime?.let { formatUptime(it) } ?: "unknown"}",
            style = Type.small,
            color = colors.mutedForeground,
        )
        val load = if (sample.load.isEmpty()) "Load unknown" else "Load " + sample.load.joinToString("  ") { "%.2f".format(it) }
        Text(load, style = Type.small, color = colors.mutedForeground)
    }
}

/** One bar for each core, filled to how busy it was. */
@Composable
private fun CoreBars(shares: List<Double>) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth().height(56.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            shares.forEach { share ->
                Box(
                    Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(4.dp)).background(colors.muted),
                    contentAlignment = Alignment.BottomCenter,
                ) {
                    Box(Modifier.fillMaxWidth().fillMaxHeight((share.coerceIn(0.0, 100.0) / 100.0).toFloat()).background(colors.primary))
                }
            }
        }
        Text("Busiest core at ${percent(shares.maxOrNull() ?: 0.0)}", style = Type.small, color = colors.mutedForeground)
    }
}

@Composable
private fun MemoryCard(sample: MonitorSample, history: History) {
    Card("Memory") {
        Text(
            "${formatBytes(sample.memory.used.toDouble())} of ${formatBytes(sample.memory.total.toDouble())} in use",
            style = Type.strong,
            color = colors.foreground,
        )
        Bar(fraction(sample.memory.used, sample.memory.total))
        Graph(history.points, top = 100.0)
        Text("${formatBytes(sample.memoryFree.toDouble())} free", style = Type.small, color = colors.mutedForeground)
        if (sample.swap.total > 0UL) {
            Text(
                "Swap ${formatBytes(sample.swap.used.toDouble())} of ${formatBytes(sample.swap.total.toDouble())}",
                style = Type.strong,
                color = colors.foreground,
            )
            Bar(fraction(sample.swap.used, sample.swap.total))
        } else {
            Text("No swap", style = Type.small, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun NetworkCard(sample: MonitorSample, history: History) {
    Card("Network") {
        Text("Received ${formatRate(sample.received)}", style = Type.strong, color = colors.foreground)
        Text("Sent ${formatRate(sample.sent)}", style = Type.strong, color = colors.foreground)
        Graph(history.points)
        if (sample.cards.isEmpty()) Text("No network cards to show.", style = Type.small, color = colors.mutedForeground)
        sample.cards.forEach { card ->
            Text(
                "${card.name} · received ${formatRate(card.received)} · sent ${formatRate(card.sent)}",
                style = Type.small,
                color = colors.mutedForeground,
            )
        }
    }
}

@Composable
private fun DiskCard(sample: MonitorSample, history: History) {
    Card("Disks") {
        Text("Read ${formatRate(sample.diskRead)}", style = Type.strong, color = colors.foreground)
        Text("Written ${formatRate(sample.diskWritten)}", style = Type.strong, color = colors.foreground)
        Graph(history.points)
        sample.drives.forEach { drive ->
            Text("${drive.name} busy ${percent(drive.busy)}", style = Type.small, color = colors.mutedForeground)
        }
        if (sample.disks.isEmpty()) Text("No mounted disks to show.", style = Type.small, color = colors.mutedForeground)
        sample.disks.forEach { disk ->
            Text(disk.mount, style = Type.strong, color = colors.foreground)
            Bar(fraction(disk.space.used, disk.space.total))
            Text(
                "${formatBytes(disk.space.used.toDouble())} of ${formatBytes(disk.space.total.toDouble())} used",
                style = Type.small,
                color = colors.mutedForeground,
            )
        }
    }
}

@Composable
private fun TemperatureCard(sample: MonitorSample) {
    Card("Temperatures") {
        sample.temperatures.forEach { reading ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(reading.name, style = Type.body, color = colors.foreground)
                val degrees = reading.celsius.roundToInt()
                Text(
                    if (reading.hot) "$degrees °C · hot" else "$degrees °C",
                    style = Type.label,
                    color = if (reading.hot) colors.destructive else colors.foreground,
                )
            }
        }
    }
}
