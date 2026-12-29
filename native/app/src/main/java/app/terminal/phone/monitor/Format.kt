package app.terminal.phone.monitor

import kotlin.math.roundToInt

/** A size in bytes, as a person reads it. */
fun formatBytes(value: Double): String {
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var size = value.coerceAtLeast(0.0)
    var unit = 0
    while (size >= 1024 && unit < units.lastIndex) {
        size /= 1024
        unit++
    }
    return when {
        unit == 0 -> "${size.roundToInt()} B"
        size >= 10 -> "${size.roundToInt()} ${units[unit]}"
        else -> "%.1f %s".format(size, units[unit])
    }
}

/** Bytes per second. */
fun formatRate(value: Double): String = "${formatBytes(value)}/s"

/** A whole percent. */
fun percent(value: Double): String = "${value.roundToInt()}%"

/** A percent with one decimal. */
fun percentOne(value: Double): String = "%.1f%%".format(value)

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
