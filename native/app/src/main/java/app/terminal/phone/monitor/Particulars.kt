package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.colors
import java.util.Locale
import kotlin.math.roundToInt
import uniffi.terminal_core.MonitorSample

internal fun degrees(celsius: Double) = "${celsius.roundToInt()} °C"

@Composable
internal fun Disks(sample: MonitorSample) = Column {
    SectionTitle("Disks", if (sample.disks.isEmpty()) "None mounted" else null)
    for (disk in sample.disks) {
        ListRow(
            disk.mount,
            value = "${percent(disk.used)} of ${formatBytes(disk.space.total.toDouble())}",
            subtitleColor = if (disk.full) colors.destructive else colors.mutedForeground
        )
    }
    ListRow("Reading", value = formatRate(sample.diskRead))
    ListRow("Writing", value = formatRate(sample.diskWritten))
    for (drive in sample.drives) ListRow(drive.name, value = "${percent(drive.busy)} busy")
}

/** One bar for each core, as high as it was busy. */
@Composable
internal fun Cores(shares: List<Double>) = Column {
    SectionTitle("Cores", "Busiest at ${percent(shares.max())}")
    Bars(shares.map { (it / 100).toFloat() }, shares.size, Modifier.padding(horizontal = ROW_MARGIN, vertical = 8.dp).height(40.dp))
}

/** What the number above doesn’t say: what the rest of the memory is for, and the swap. */
@Composable
internal fun Memory(sample: MonitorSample) = Column {
    SectionTitle("Memory")
    // Linux keeps files in memory it isn't using, and hands that back when a program asks.
    val spare = sample.memory.total.toDouble() - sample.memory.used.toDouble()
    ListRow("Cache", value = "${formatBytes(spare - sample.memoryFree.toDouble())}, freed when needed")
    ListRow("Not used at all", value = formatBytes(sample.memoryFree.toDouble()))
    val swap = sample.swap
    ListRow(
        "Swap",
        value = if (swap.total == 0UL) "None" else "${formatBytes(swap.used.toDouble())} of ${formatBytes(swap.total.toDouble())}"
    )
}

@Composable
internal fun Cards(sample: MonitorSample) = Column {
    SectionTitle("Network")
    for (card in sample.cards) ListRow(card.name, value = "${formatRate(card.received)} in, ${formatRate(card.sent)} out")
}

@Composable
internal fun Temperatures(sample: MonitorSample) = Column {
    SectionTitle("Temperatures")
    for (reading in sample.temperatures) {
        ListRow(
            reading.name,
            value = degrees(reading.celsius) + if (reading.hot) ", hot" else "",
            subtitleColor = if (reading.hot) colors.destructive else colors.mutedForeground
        )
    }
}

@Composable
internal fun Server(sample: MonitorSample) = Column {
    SectionTitle("Server")
    ListRow("Up", value = sample.uptime?.let(::formatUptime) ?: "Unknown")
    ListRow("Load", value = sample.load.joinToString("  ") { "%.2f".format(Locale.ROOT, it) }.ifEmpty { "Unknown" })
}
