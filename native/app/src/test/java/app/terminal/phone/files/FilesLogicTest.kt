package app.terminal.phone.files

import org.junit.Assert.assertEquals
import org.junit.Test

class FilesLogicTest {
    @Test
    fun typedPathsAreResolved() {
        assertEquals("/etc", resolvePath(" /etc/ ", "/home/a", "/home/a"))
        assertEquals("/home/a/x", resolvePath("~/x", "/tmp", "/home/a"))
        assertEquals("/home/a", resolvePath("~", "/tmp", "/home/a"))
        assertEquals("/srv/b", resolvePath("../b", "/srv/a", "/home/a"))
        assertEquals("/", resolvePath("../../..", "/srv/a", "/home/a"))
    }

    @Test
    fun copiesGetFreeNames() {
        assertEquals("a copy.txt", copyName("a.txt", false, setOf("a.txt")))
        assertEquals("a copy 2.txt", copyName("a.txt", false, setOf("a.txt", "a copy.txt")))
        assertEquals(".env copy", copyName(".env", false, setOf(".env")))
        assertEquals("v1.2 copy", copyName("v1.2", true, setOf("v1.2")))
    }

    @Test
    fun crumbs_start_at_the_home_folder_when_inside_it() {
        assertEquals(listOf("~" to "/home/deploy", "app" to "/home/deploy/app"), crumbsOf("/home/deploy/app", "/home/deploy"))
        assertEquals(listOf("/" to "/", "home" to "/home", "deployed" to "/home/deployed"), crumbsOf("/home/deployed", "/home/deploy"))
        assertEquals(listOf("/" to "/", "etc" to "/etc"), crumbsOf("/etc", "/"))
    }

    @Test
    fun ages_fit_the_end_of_a_row() {
        val day = 86_400_000L
        assertEquals(
            listOf("now", "5m", "6d", "2w", "2mo", "1y"),
            listOf(0L, 300_000L, 6 * day, 15 * day, 61 * day, 400 * day).map {
                shortAgo(0, it)
            }
        )
    }
}
