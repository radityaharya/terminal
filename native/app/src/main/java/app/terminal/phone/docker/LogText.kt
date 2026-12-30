package app.terminal.phone.docker

/** How bad a line of a log says it is. `mark` stands at its edge, so that colour is not the only sign. */
internal enum class Level(val mark: String, val word: String) {
    Error("E", "Error"),
    Warning("W", "Warning")
}

/** The timestamp a line starts with: how many characters it takes, and its time of day. */
internal data class Stamp(val length: Int, val clock: String)

private val STAMP = Regex("""^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?(?=\s|$) ?""")

internal fun stampOf(line: String): Stamp? = STAMP.find(line)?.let { Stamp(it.value.length, it.groupValues[1]) }

// Capitals, brackets, `level=` and a leading word are how programs name a level. A bare “error” in a sentence is not one.
private val ERROR = levelPattern("ERROR|ERR|FATAL|CRITICAL|CRIT|PANIC", "error|err|fatal|crit|critical|emerg|alert|panic")
private val WARNING = levelPattern("WARN|WARNING", "warn|warning")

private fun levelPattern(capitals: String, words: String) = Regex(
    """\b(?:$capitals)\b|(?i:\[(?:$words)]|\blevel"?[=:] ?"?(?:$words)\b|^\s*(?:$words):)"""
)

/** `message` is the line without its timestamp. */
internal fun levelOf(message: String): Level? = when {
    ERROR.containsMatchIn(message) -> Level.Error
    WARNING.containsMatchIn(message) -> Level.Warning
    else -> null
}
