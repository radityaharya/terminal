package app.terminal.phone.files

import java.util.Locale
import uniffi.terminal_core.CoreException

internal fun sizeText(bytes: Long): String {
    val units = listOf("KB", "MB", "GB", "TB")
    if (bytes < 1024) return "$bytes B"
    var value = bytes / 1024.0
    var unit = 0
    while (value >= 1024 && unit < units.lastIndex) {
        value /= 1024
        unit++
    }
    return String.format(Locale.getDefault(), "%.1f %s", value, units[unit])
}

/** How long ago, short enough for the end of a row: “5m”, “2h”, “6d”, “3w”, “2mo” or “1y”. Both times are in milliseconds. */
internal fun shortAgo(then: Long, now: Long): String {
    val minutes = (now - then) / 60_000
    val days = minutes / (24 * 60)
    return when {
        minutes < 1 -> "now"
        minutes < 60 -> "${minutes}m"
        days < 1 -> "${minutes / 60}h"
        days < 7 -> "${days}d"
        days < 60 -> "${days / 7}w"
        days < 365 -> "${days / 30}mo"
        else -> "${days / 365}y"
    }
}

/** What went wrong, in words for the person. `what` is what was being done, such as “delete notes.txt”. */
internal fun problemText(failed: CoreException, what: String): String {
    val said = failed.message.orEmpty()
    return when {
        "Permission denied (" in said -> said
        "Permission denied" in said -> "Couldn’t $what: you don’t have permission for it on this server."
        "Directory not empty" in said -> "Couldn’t $what: the folder isn’t empty. Delete what is in it first."
        "Read-only file system" in said -> "Couldn’t $what: that part of the server is read-only."
        "No space left" in said -> "Couldn’t $what: the server’s disk is full."
        "No such file" in said -> "Couldn’t $what: it is no longer there."
        said.isBlank() -> "Couldn’t $what."
        else -> said
    }
}
