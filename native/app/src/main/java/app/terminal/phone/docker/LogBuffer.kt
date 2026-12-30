package app.terminal.phone.docker

import java.io.ByteArrayOutputStream

private const val CHUNK = 500

/** A line longer than this is cut, so that one can't stall the screen. */
private const val LONGEST = 2_000

private val ANSI = Regex("\u001B\\[[0-9;?]*[ -/]*[@-~]")

/** The lines of a log as they were at one moment. */
internal class LogLines(
    private val chunks: List<List<String>>,
    private val tail: List<String>,
    /** How many lines before the first of these have been let go. */
    val dropped: Long,
    /** The length of the longest line. */
    val widest: Int
) {
    val size = chunks.size * CHUNK + tail.size

    operator fun get(index: Int): String = if (index < chunks.size * CHUNK) {
        chunks[index / CHUNK][index % CHUNK]
    } else {
        tail[index - chunks.size * CHUNK]
    }

    /** The newest lines that fit in `most` characters, oldest first. The clipboard can't take more. */
    fun last(most: Int): List<String> {
        var room = most
        var from = size
        while (from > 0 && room >= get(from - 1).length + 1) {
            room -= get(from - 1).length + 1
            from--
        }
        return (from until size).map(::get)
    }

    /** The numbers, counted from the first line ever, of those that hold `query`. */
    fun matches(query: String): List<Long> = if (query.isEmpty()) {
        emptyList()
    } else {
        (0 until size).filter { get(it).contains(query, ignoreCase = true) }.map { dropped + it }
    }

    companion object {
        val EMPTY = LogLines(emptyList(), emptyList(), 0, 0)
    }
}

/**
 * The newest lines of a log, up to `most`. Full chunks are shared with the snapshots, so taking
 * one costs little however long the log is. Used from one thread.
 */
internal class LogBuffer(private val most: Int = 50_000) {
    private val chunks = ArrayDeque<List<String>>()
    private var tail = ArrayList<String>(CHUNK)
    private var dropped = 0L
    private var widest = 0
    private val partial = ByteArrayOutputStream()

    /** Cuts `data` into lines. What has no newline yet waits for the rest. */
    fun write(data: ByteArray) {
        var from = 0
        for (index in data.indices) {
            if (data[index] == '\n'.code.toByte()) {
                keep(data, from, index)
                line()
                from = index + 1
            }
        }
        keep(data, from, data.size)
    }

    /** Puts what is left, without a newline, in as a line of its own. */
    fun end() {
        if (partial.size() > 0) line()
    }

    fun snapshot() = LogLines(chunks.toList(), tail.toList(), dropped, widest)

    private fun keep(data: ByteArray, from: Int, to: Int) {
        // Four bytes can make one character. What goes past that is cut anyway.
        val room = LONGEST * 4 - partial.size()
        partial.write(data, from, minOf(to - from, room).coerceAtLeast(0))
    }

    private fun line() {
        val text = String(partial.toByteArray(), Charsets.UTF_8).trimEnd('\r').replace(ANSI, "").replace("\t", "    ")
        partial.reset()
        val line = if (text.length > LONGEST) text.take(LONGEST) + "…" else text
        widest = maxOf(widest, line.length)
        tail.add(line)
        if (tail.size == CHUNK) {
            chunks.addLast(tail)
            tail = ArrayList(CHUNK)
        }
        if (chunks.size * CHUNK + tail.size > most) {
            chunks.removeFirst()
            dropped += CHUNK
        }
    }
}
