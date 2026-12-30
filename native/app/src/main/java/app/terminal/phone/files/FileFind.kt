package app.terminal.phone.files

/** Where each `query` starts in `text`, one after another. */
internal fun occurrences(text: CharSequence, query: String): List<Int> {
    if (query.isEmpty()) return emptyList()
    val found = ArrayList<Int>()
    var at = text.indexOf(query, ignoreCase = true)
    while (at >= 0) {
        found += at
        at = text.indexOf(query, at + query.length, ignoreCase = true)
    }
    return found
}

/** What was found in a file: where each match starts, how long it is, and which one is chosen. */
internal data class Found(val starts: List<Int>, val length: Int, val at: Int) {
    /** Where the chosen match starts. */
    val current: Int? get() = starts.getOrNull(at)

    /** Calls `paint` for each match that shows between `from` and `to`, counted from `from`. */
    fun marks(from: Int, to: Int, paint: (start: Int, end: Int, chosen: Boolean) -> Unit) {
        // The first match that ends after `from`.
        var index = starts.binarySearch(from - length + 1).let { if (it < 0) -it - 1 else it }
        while (index < starts.size && starts[index] < to) {
            val start = starts[index]
            paint(maxOf(start, from) - from, minOf(start + length, to) - from, index == at)
            index++
        }
    }
}
