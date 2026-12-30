package app.terminal.phone.terminal

private val ESCAPES = Regex("\u001b(\\[[0-?]*[ -/]*[@-~]|\\][^\u0007\u001b]*(\u0007|\u001b\\\\)|[@-Z\\\\-_()][0-9A-Za-z]?)")
private val CONTROLS = Regex("[\\x00-\\x08\\x0b-\\x1f\\x7f]")
private const val LONGEST = 2_000

/** What a terminal printed, as plain lines, for finding in. A program that redraws the screen leaves what it drew. */
class Transcript(private val most: Int) {
    private val lines = ArrayDeque<String>()
    private var partial = ""

    /** The start of a character whose other bytes are still on their way. */
    private var cut = ByteArray(0)

    /** The line being written, such as a prompt. */
    @get:Synchronized
    val last: String get() = clean(partial)

    /** The newest line with anything on it, to know a terminal by. */
    @get:Synchronized
    val glance: String get() = last.trim().ifEmpty { lines.lastOrNull { it.isNotBlank() }.orEmpty().trim() }

    @Synchronized
    fun add(data: ByteArray) {
        val bytes = cut + data
        val whole = bytes.size - unfinished(bytes)
        cut = bytes.copyOfRange(whole, bytes.size)
        var text = partial + String(bytes, 0, whole, Charsets.UTF_8)
        var end = text.indexOf('\n')
        while (end >= 0) {
            lines.addLast(clean(text.substring(0, end)))
            text = text.substring(end + 1)
            end = text.indexOf('\n')
        }
        partial = text.takeLast(LONGEST * 4)
        while (lines.size > most) lines.removeFirst()
    }

    /** The newest lines that have `query` in them, newest first. */
    @Synchronized
    fun find(query: String, limit: Int = 200): List<String> =
        (lines.asReversed().asSequence()).filter { it.contains(query, ignoreCase = true) }.take(limit).toList()

    // What a carriage return wrote over is gone from the screen too.
    private fun clean(line: String) = line.replace(ESCAPES, "").trimEnd('\r').substringAfterLast('\r').replace(CONTROLS, "").take(LONGEST)

    /** How many bytes at the end are a character that isn't all there. */
    private fun unfinished(bytes: ByteArray): Int {
        for (back in 1..minOf(3, bytes.size)) {
            val byte = bytes[bytes.size - back].toInt() and 0xFF
            val length = when {
                byte >= 0xF0 -> 4
                byte >= 0xE0 -> 3
                byte >= 0xC0 -> 2
                byte >= 0x80 -> continue
                else -> 1
            }
            return if (length > back) back else 0
        }
        return 0
    }
}
