package app.terminal.phone.servers

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HostListTest {
    private val servers = listOf(
        Saved(id = "a", name = "web", host = "192.0.2.1", user = "root", group = "Work"),
        Saved(id = "b", name = "api", host = "192.0.2.2", user = "root", group = "Work"),
        Saved(id = "c", name = "nas", host = "192.0.2.3", user = "me", group = "Home"),
        Saved(id = "d", name = "pi", host = "192.0.2.4", user = "me"),
        Saved(id = "e", name = "old-web", host = "192.0.2.5", user = "me")
    )

    private val more = List(4) { Saved(id = "x$it", name = "node-$it", host = "192.0.2.2$it", user = "me") }

    private fun sections(
        query: String = "",
        folded: Set<String> = emptySet(),
        used: Map<String, Long> = emptyMap(),
        of: List<Saved> = servers
    ) = (hostList(of, query, folded, used) { Link.None } as HostList.Sections).sections

    @Test
    fun recent_then_groups_with_the_rest_last() {
        val used = mapOf("a" to 1L, "c" to 2L)
        assertEquals("a few hosts are not listed twice", listOf("Home", "Work", "No group"), sections(used = used).map { it.title })
        val all = sections(used = used, of = servers + more)
        assertEquals(listOf("Recent", "Home", "Work", "No group"), all.map { it.title })
        assertEquals(listOf("c", "a"), all[0].hosts.map { it.id })
        assertEquals(listOf("api", "web"), all[2].hosts.map { it.title })
    }

    @Test
    fun a_folded_group_keeps_its_count() {
        val work = sections(folded = setOf("Work")).first { it.title == "Work" }
        assertEquals(2, work.count)
        assertTrue(work.hosts.isEmpty())
    }

    @Test
    fun search_is_over_everything_with_names_first() {
        assertEquals(listOf("web", "old-web"), sections("web").single().hosts.map { it.title })
        assertEquals(listOf("web"), sections("ssh root@192.0.2.1").single().hosts.map { it.title })
        assertTrue(hostList(servers, "zzz", emptySet(), emptyMap()) { Link.None } is HostList.NoMatch)
    }

    @Test
    fun quick_connect_knows_what_is_saved() {
        assertEquals("web", (quickFor("root@192.0.2.1:22", servers) as Quick.Connect).savedAs)
        assertEquals(null, (quickFor("root@192.0.2.1:2200", servers) as Quick.Connect).savedId)
        assertEquals(Quick.NeedsUser, quickFor("ssh example.com", servers))
        assertEquals(null, quickFor("web", servers))
    }

    @Test
    fun marks_are_two_letters_whatever_the_name() {
        val names = listOf("web-01", "db-primary", "nas", "192.0.2.40", "node12", "x", "مخدم المنزل", "🚀")
        assertEquals(listOf("w1", "dp", "na", "40", "no", "x", "ما", "··"), names.map(::lettersOf))
        assertEquals(Mark.of("web-01").family, Mark.of("web-02").family)
    }

    @Test
    fun ago_is_short() {
        val minute = 60_000L
        val spans = listOf(-5L, 0L, 5 * minute, 125 * minute, 50 * 60 * minute, 15 * 1440 * minute, 45 * 1440 * minute, 800 * 1440 * minute)
        assertEquals(listOf("now", "now", "5m", "2h", "2d", "2w", "1mo", "2y"), spans.map { ago(it) })
    }
}
