package app.terminal.phone.monitor

import uniffi.terminal_core.MonitorDisk
import uniffi.terminal_core.MonitorSample

private const val BUSY_CPU = 85.0
private const val FULL_MEMORY = 90.0
private const val FULL_DISK = 90.0

/** One of the four numbers at the top. `high` says in words that it needs a look. */
internal data class Gauge(
    val name: String,
    val value: String,
    val note: String,
    val high: Boolean,
    val trend: Trend,
    /** The top of the chart, or null to fit what it shows. */
    val top: Float?,
    val description: String
)

internal val MonitorDisk.used get() = fraction(space.used, space.total) * 100

/** The disk that is closest to full, which is the one that matters. */
internal fun MonitorSample.fullest(): MonitorDisk? = disks.maxByOrNull { it.used }

internal fun gauges(state: MonitorState.Ready): List<Gauge> = listOf(cpu(state), memory(state), disk(state), network(state))

private fun cpu(state: MonitorState.Ready): Gauge {
    val sample = state.sample
    val high = sample.cpu >= BUSY_CPU
    val cores = if (sample.cores == 1u) "1 core" else "${sample.cores} cores"
    return Gauge(
        "CPU",
        percent(sample.cpu),
        if (high) "Working hard" else cores,
        high,
        state.cpu,
        100f,
        "CPU ${percent(sample.cpu)}, at most ${percent(state.cpu.highest.toDouble())} in the last minutes"
    )
}

private fun memory(state: MonitorState.Ready): Gauge {
    val memory = state.sample.memory
    val used = fraction(memory.used, memory.total) * 100
    val high = used >= FULL_MEMORY
    val of = "${formatBytes(memory.used.toDouble())} of ${formatBytes(memory.total.toDouble())}"
    return Gauge(
        "Memory",
        percent(used),
        if (high) "Memory nearly full" else of,
        high,
        state.memory,
        100f,
        "Memory ${percent(used)} in use, $of" + if (high) ", nearly full" else ""
    )
}

private fun disk(state: MonitorState.Ready): Gauge {
    val sample = state.sample
    val disk = sample.fullest()
    val rate = formatRate(sample.diskRead + sample.diskWritten)
    val used = disk?.used ?: 0.0
    val high = used >= FULL_DISK
    val free = disk?.let { "${formatBytes((it.space.total - it.space.used).toDouble())} free on ${it.mount}" }
    return Gauge(
        "Disk",
        if (disk == null) rate else percent(used),
        when {
            high -> "Disk nearly full"
            else -> free ?: "Reading and writing"
        },
        high,
        state.disk,
        null,
        listOfNotNull("Disk ${percent(used)} full".takeIf { disk != null }, free, "reading and writing $rate").joinToString()
    )
}

private fun network(state: MonitorState.Ready): Gauge {
    val sample = state.sample
    val down = formatRate(sample.received)
    val up = formatRate(sample.sent)
    return Gauge("Network", down, "↓ in  ↑ $up", false, state.network, null, "Network receiving $down, sending $up")
}
