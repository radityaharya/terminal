package app.terminal.phone.monitor

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import java.util.Locale
import kotlin.math.roundToInt
import uniffi.terminal_core.MonitorSample

/** A name on the left and its number on the right. */
@Composable
private fun Reading(label: String, value: String, valueColor: Color = colors.foreground) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            label,
            Modifier.weight(1f),
            style = Type.small,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.MiddleEllipsis
        )
        Text(value, style = Type.mono, color = valueColor, maxLines = 1)
    }
}

@Composable
internal fun ServerFacts(sample: MonitorSample) {
    Card {
        Reading("Up", sample.uptime?.let(::formatUptime) ?: "Unknown")
        val load = sample.load.joinToString("  ") { "%.2f".format(Locale.ROOT, it) }
        Reading("Load", load.ifEmpty { "Unknown" })
        sample.temperatures.maxByOrNull { it.celsius }?.let {
            val degrees = "${it.celsius.roundToInt()} °C"
            Reading("Warmest", if (it.hot) "$degrees · hot" else degrees, if (it.hot) colors.destructive else colors.foreground)
        }
    }
}

/** One bar for each core, filled to how busy it was. */
@Composable
internal fun ProcessorCard(sample: MonitorSample) {
    val shares = sample.coreShares
    if (shares.isEmpty()) return
    Card("Cores") {
        val busiest = "Busiest at ${percent(shares.max())}"
        Row(
            Modifier.fillMaxWidth().height(48.dp).semantics { contentDescription = "${shares.size} cores. $busiest" },
            horizontalArrangement = Arrangement.spacedBy(if (shares.size > 32) 1.dp else 4.dp)
        ) {
            for (share in shares) {
                Box(
                    Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(3.dp)).background(colors.muted),
                    contentAlignment = Alignment.BottomCenter
                ) {
                    Box(Modifier.fillMaxWidth().fillMaxHeight((share / 100).toFloat().coerceIn(0f, 1f)).background(colors.primary))
                }
            }
        }
        Text(busiest, style = Type.small, color = colors.mutedForeground)
    }
}

@Composable
internal fun MemoryCard(sample: MonitorSample) {
    Card("Memory") {
        Reading("In use", formatBytes(sample.memory.used.toDouble()))
        Reading("Free", formatBytes(sample.memoryFree.toDouble()))
        Reading("Total", formatBytes(sample.memory.total.toDouble()))
        if (sample.swap.total > 0UL) {
            Reading("Swap", "${formatBytes(sample.swap.used.toDouble())} of ${formatBytes(sample.swap.total.toDouble())}")
            Bar(fraction(sample.swap.used, sample.swap.total))
        } else {
            Reading("Swap", "None")
        }
    }
}

@Composable
internal fun DisksCard(sample: MonitorSample) {
    Card("Disks") {
        if (sample.disks.isEmpty()) Text("No mounted disks to show.", style = Type.small, color = colors.mutedForeground)
        for (disk in sample.disks) {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Reading(disk.mount, "${formatBytes(disk.space.used.toDouble())} of ${formatBytes(disk.space.total.toDouble())}")
                Bar(fraction(disk.space.used, disk.space.total), if (disk.used >= 90) colors.warning else colors.primary)
            }
        }
        Reading("Reading", formatRate(sample.diskRead))
        Reading("Writing", formatRate(sample.diskWritten))
        for (drive in sample.drives) Reading("${drive.name} busy", percent(drive.busy))
    }
}

@Composable
internal fun NetworkCard(sample: MonitorSample) {
    Card("Network") {
        if (sample.cards.isEmpty()) Text("No network cards to show.", style = Type.small, color = colors.mutedForeground)
        for (card in sample.cards) {
            Reading(card.name, "↓ ${formatRate(card.received)}  ↑ ${formatRate(card.sent)}")
        }
    }
}

@Composable
internal fun TemperatureCard(sample: MonitorSample) {
    Card("Temperatures") {
        for (reading in sample.temperatures) {
            val degrees = "${reading.celsius.roundToInt()} °C"
            Reading(
                reading.name,
                if (reading.hot) "$degrees · hot" else degrees,
                if (reading.hot) colors.destructive else colors.foreground
            )
        }
    }
}
