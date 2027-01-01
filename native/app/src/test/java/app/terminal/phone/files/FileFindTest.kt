package app.terminal.phone.files

import org.junit.Assert.assertEquals
import org.junit.Test

class FileFindTest {
    @Test
    fun matches_are_found_without_overlap_and_whatever_their_case() {
        assertEquals(listOf(0, 2), occurrences("aAaa", "aa"))
        assertEquals(emptyList<Int>(), occurrences("abc", ""))
    }

    @Test
    fun a_line_is_marked_with_what_shows_in_it() {
        val marked = mutableListOf<Triple<Int, Int, Boolean>>()
        Found(listOf(1, 8, 20), 4, at = 1).marks(10, 22) { start, end, chosen -> marked += Triple(start, end, chosen) }
        assertEquals(listOf(Triple(0, 2, true), Triple(10, 12, false)), marked)
    }

    @Test
    fun lines_know_where_they_start_even_with_windows_endings() {
        assertEquals(listOf(0, 4, 7), codeLines("ab\r\ncd\ne").map { it.start })
    }
}
