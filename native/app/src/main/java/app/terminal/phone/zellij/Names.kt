package app.terminal.phone.zellij

import uniffi.terminal_core.ZellijMode
import uniffi.terminal_core.ZellijSession

/** Why a new name can’t be used, or null when it can. */
internal fun nameProblem(name: String, taken: List<String>): String? = when {
    name.isEmpty() -> "Type a name."
    name.contains('/') -> "A name can’t contain “/”."
    name == "." || name == ".." -> "A name can’t be “.” or “..”."
    name.startsWith("-") -> "A name can’t start with “-”."
    name in taken -> "There is already a session called “$name”."
    else -> null
}

internal fun freeName(taken: List<String>): String = generateSequence(1) { it + 1 }.map { "session-$it" }.first { it !in taken }

/** Whether the server can be asked about this session: a leading dash would be read as an option. */
internal val ZellijSession.usable get() = !name.startsWith("-")

private val AGE = Regex("^(\\d+) ?([a-z]+)")

/** Zellij’s age, such as “2days 3h 5s”, cut to its largest part in words. */
internal fun ageText(age: String): String? {
    val (count, unit) = AGE.find(age.trim())?.destructured ?: return null
    val word = when (unit) {
        "s", "sec", "secs" -> "s"
        "m", "min", "mins" -> "min"
        "h" -> "h"
        "day", "days" -> if (count == "1") "day" else "days"
        "month", "months" -> if (count == "1") "month" else "months"
        "year", "years" -> if (count == "1") "year" else "years"
        else -> unit
    }
    return "$count $word"
}

/** Says the state in words, so that it isn’t shown by colour alone. */
internal fun statusText(session: ZellijSession): String {
    if (!session.usable) return "Its name can’t be used here."
    val clients = session.clients?.toInt() ?: 0
    val state = when {
        session.ended -> "Ended"
        clients > 1 -> "$clients attached"
        clients == 1 -> "Attached"
        else -> "Running"
    }
    val made = ageText(session.age)?.let { ", made $it ago" }.orEmpty()
    return state + made
}

/** The same for the end of a row, such as “2d”. */
internal fun shortAge(age: String): String? {
    val (count, unit) = AGE.find(age.trim())?.destructured ?: return null
    return count + if (unit.startsWith("mo")) "mo" else unit.take(1)
}

/** How to go to it. */
internal val ZellijSession.mode get() = if (ended) ZellijMode.REVIVE else ZellijMode.ATTACH
