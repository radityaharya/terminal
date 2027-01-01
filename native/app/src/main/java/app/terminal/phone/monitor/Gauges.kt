package app.terminal.phone.monitor

import app.terminal.phone.ui.plural
import uniffi.terminal_core.MonitorDisk

private const val BUSY_CPU = 85.0
private const val FULL_MEMORY = 90.0
private const val FULL_DISK = 90.0

/** One of the numbers at the top. `high` is that it needs a look, which `about` then says. */
internal data class Gauge(
    val value: String,
    val about: String,
    val high: Boolean,
    val trend: Trend,
    /** The top of the chart, or null to fit what it shows. */
    val top: Float?,
    val description: String
)

internal val MonitorDisk.used get() = fraction(space.used, space.total) * 100

internal val MonitorDisk.full get() = used >= FULL_DISK

internal fun gauges(state: MonitorState.Ready): List<Gauge> = listOf(cpu(state), memory(state), network(state), disk(state))

private fun cpu(state: MonitorState.Ready): Gauge {
    val sample = state.sample
    val high = sample.cpu >= BUSY_CPU
    return Gauge(
        percent(sample.cpu),
        if (high) "Processor, working hard" else "Processor, ${plural(sample.cores.toInt(), "core")}",
        high,
        state.cpu,
        100f,
        "at most ${percent(state.cpu.highest.toDouble())} in the last minutes"
    )
}

private fun memory(state: MonitorState.Ready): Gauge {
    val memory = state.sample.memory
    val used = fraction(memory.used, memory.total) * 100
    val high = used >= FULL_MEMORY
    return Gauge(
        formatBytes(memory.used.toDouble()),
        "Memory, ${if (high) "nearly all " else ""}of ${formatBytes(memory.total.toDouble())}",
        high,
        state.memory,
        100f,
        "${percent(used)} in use"
    )
}

private fun network(state: MonitorState.Ready): Gauge {
    val sample = state.sample
    val sent = formatRate(sample.sent)
    return Gauge(formatRate(sample.received), "Network in, $sent out", false, state.network, null, "sending $sent")
}

private fun disk(state: MonitorState.Ready): Gauge {
    val sample = state.sample
    val rate = formatRate(sample.diskRead + sample.diskWritten)
    return Gauge(rate, "Disks, read and written", false, state.disk, null, "at the disks")
}
