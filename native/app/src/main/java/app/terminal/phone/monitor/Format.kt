package app.terminal.phone.monitor

import java.util.Locale
import kotlin.math.roundToInt
import uniffi.terminal_core.MonitorProcess

/** A size in bytes, as a person reads it. */
fun formatBytes(value: Double): String {
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var size = value.coerceAtLeast(0.0)
    var unit = 0
    // Above 999 it takes four digits, which is the next unit's job.
    while (size >= 999.5 && unit < units.lastIndex) {
        size /= 1024
        unit++
    }
    return when {
        unit == 0 -> "${size.roundToInt()} B"
        size >= 10 -> "${size.roundToInt()} ${units[unit]}"
        else -> "%.1f %s".format(Locale.ROOT, size, units[unit])
    }
}

/** Bytes per second. */
fun formatRate(value: Double): String = "${formatBytes(value)}/s"

/** A whole percent. */
fun percent(value: Double): String = "${value.roundToInt()}%"

/** A percent with one decimal. */
fun percentOne(value: Double): String = "%.1f%%".format(Locale.ROOT, value)

/** Seconds since the server started, in days, hours and minutes. */
fun formatUptime(seconds: Double): String {
    val total = seconds.toLong()
    val days = total / 86_400
    val hours = total % 86_400 / 3_600
    val minutes = total % 3_600 / 60
    return when {
        days > 0 -> "$days d $hours h"
        hours > 0 -> "$hours h $minutes min"
        else -> "$minutes min"
    }
}

/** Used over total, from 0 to 1. */
fun fraction(used: ULong, total: ULong): Double = if (total == 0UL) 0.0 else used.toDouble() / total.toDouble()

internal val MonitorProcess.title get() = name.ifBlank { "PID $pid" }
