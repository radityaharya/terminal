package app.terminal.phone.files

/**
 * The lines of both files in order, marked ' ' for both, '-' for the old one only and '+' for the new one only.
 * Null when they differ too much to line up on a phone.
 */
internal fun difference(old: List<String>, new: List<String>): List<Pair<Char, String>>? {
    var start = 0
    while (start < old.size && start < new.size && old[start] == new[start]) start++
    var end = 0
    while (end < old.size - start && end < new.size - start && old[old.size - 1 - end] == new[new.size - 1 - end]) end++
    val a = old.subList(start, old.size - end)
    val b = new.subList(start, new.size - end)
    // The table of the longest common lines grows with both sides.
    if (a.size.toLong() * b.size > 4_000_000) return null
    val common = Array(a.size + 1) { IntArray(b.size + 1) }
    for (i in a.indices.reversed()) {
        for (j in b.indices.reversed()) {
            common[i][j] = if (a[i] == b[j]) common[i + 1][j + 1] + 1 else maxOf(common[i + 1][j], common[i][j + 1])
        }
    }
    val out = old.take(start).mapTo(mutableListOf()) { ' ' to it }
    var i = 0
    var j = 0
    while (i < a.size || j < b.size) {
        when {
            i < a.size && j < b.size && a[i] == b[j] -> {
                out.add(' ' to a[i])
                i++
                j++
            }

            j >= b.size || (i < a.size && common[i + 1][j] >= common[i][j + 1]) -> out.add('-' to a[i++])

            else -> out.add('+' to b[j++])
        }
    }
    old.takeLast(end).forEach { out.add(' ' to it) }
    return out
}
