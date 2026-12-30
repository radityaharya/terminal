package app.terminal.phone.files

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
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

/** How long ago, in words for the last week and as a date before that. Both times are in milliseconds. */
internal fun agoText(then: Long, now: Long): String {
    val minutes = (now - then) / 60_000
    return when {
        minutes < 1 -> "just now"

        minutes < 60 -> "$minutes min ago"

        minutes < 24 * 60 -> "${minutes / 60} h ago"

        minutes < 48 * 60 -> "yesterday"

        minutes < 7 * 24 * 60 -> "${minutes / (24 * 60)} days ago"

        else -> {
            val sameYear = yearOf(then) == yearOf(now)
            SimpleDateFormat(if (sameYear) "d MMM" else "d MMM yyyy", Locale.getDefault()).format(Date(then))
        }
    }
}

private fun yearOf(time: Long) = Calendar.getInstance().apply { timeInMillis = time }.get(Calendar.YEAR)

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
