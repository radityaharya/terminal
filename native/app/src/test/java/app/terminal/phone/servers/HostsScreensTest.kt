package app.terminal.phone.servers

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import app.terminal.phone.graph
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private val servers = listOf(
    Saved(id = "1", name = "web-01", host = "192.0.2.11", user = "deploy", group = "Acme", color = "#e95420"),
    Saved(id = "2", name = "web-02", host = "192.0.2.12", user = "deploy", group = "Acme", color = "#e95420"),
    Saved(id = "3", name = "db-primary", host = "db.example.com", user = "postgres", port = 2222, group = "Acme"),
    Saved(id = "4", name = "build", host = "192.0.2.40", user = "ci", group = "Acme", icon = "terminal"),
    Saved(id = "5", name = "nas", host = "nas.example.com", user = "noor", group = "Personal", icon = "monitor"),
    Saved(id = "6", name = "مخدم المنزل 🚀", host = "192.0.2.60", user = "root", group = "Personal"),
    Saved(
        id = "7",
        name = "a-host-with-a-very-long-name-that-goes-on-and-on-past-the-edge",
        host = "h".repeat(60) + ".example.com",
        user = "u".repeat(32),
        port = 65535
    )
)

private val used = mapOf("1" to 3L, "5" to 2L)

private fun link(server: Saved) = when (server.id) {
    "1" -> Link.Connected
    "3" -> Link.Connecting
    else -> Link.None
}

private fun state(query: String = "", group: String = ALL, of: List<Saved> = servers, folded: Set<String> = emptySet()) =
    HostsState(chipsFor(of), group, quickFor(query, of), hostList(of, query, group, folded, used, ::link))

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class HostsScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun a_deleted_host_comes_back_as_it_was() {
        val saved = graph.servers
        saved.put(Saved(id = "keep-a", name = "a", host = "192.0.2.1", user = "root"))
        saved.put(Saved(id = "keep-b", name = "b", host = "192.0.2.2", port = 2222, user = "me", group = "Lab", jumps = listOf("keep-a")))
        saved.put(Saved(id = "keep-c", name = "c", host = "192.0.2.3", user = "root"))
        graph.profiles.chooseServerKey("keep-b", "/keys/one")
        val before = saved.all

        val removed = saved.remove("keep-b")!!
        assertEquals(listOf("keep-a", "keep-c"), saved.all.map { it.id })
        saved.restore(removed)

        assertEquals(before, saved.all)
        assertEquals("/keys/one", graph.profiles.serverKey("keep-b"))
    }

    private fun draw(name: String, state: HostsState, query: String = "") = compose.draw(name) { HostsContent(state, query) }

    @Test
    fun filled() = draw(
        "hosts-filled",
        state(of = servers + List(6) { Saved(id = "n$it", name = "node-0$it", host = "192.0.2.7$it", user = "deploy", group = "Rack") })
    )

    @Test
    fun filtered_and_folded() = draw("hosts-filtered", state(group = "Personal"))

    @Test
    fun folded() = draw("hosts-folded", state(folded = setOf("Acme")))

    @Test
    fun many() = draw(
        "hosts-many",
        state(
            of = List(300) {
                Saved(id = "m$it", name = "node-%03d".format(it), host = "192.0.2.${it % 250}", user = "root", group = "Rack ${it % 3}")
            }
        )
    )

    @Test
    fun empty() = draw("hosts-empty", state(of = emptyList()))

    @Test
    fun quick_connect() = draw("hosts-quick", state("ssh root@192.0.2.99 -p 2222"), "ssh root@192.0.2.99 -p 2222")

    @Test
    fun quick_connect_saved() = draw("hosts-quick-saved", state("deploy@192.0.2.11"), "deploy@192.0.2.11")

    @Test
    fun needs_user() = draw("hosts-needs-user", state("ssh example.com"), "ssh example.com")

    @Test
    fun searching() = draw("hosts-search", state("web"), "web")

    @Test
    fun nothing_found() = draw("hosts-nothing", state("zebra"), "zebra")

    @Test
    fun tools() = draw(
        "hosts-tools",
        state().copy(tools = Tools(servers[0].asHost(Link.Connected), remembersPassword = true))
    )

    @Test
    fun tools_with_terminals() = draw(
        "hosts-tools-long",
        state().copy(tools = Tools(servers[6].asHost(), terminals = listOf("a" to "web-01", "b" to "web-01 2")))
    )

    private fun edit(name: String, state: EditHostState) = compose.draw(name) { EditHostContent(state) }

    @Test
    fun add() = edit("edit-add", EditHostState(HostForm(), adding = true, groups = listOf("Acme", "Personal")))

    @Test
    fun edit_filled() = edit(
        "edit-filled",
        EditHostState(
            HostForm("db.example.com", "postgres", "2222", "db-primary", "Acme", "/keys/work-ed25519", "1"),
            adding = false,
            groups = listOf("Acme", "Personal"),
            jumps = servers.map { it.asHost() }
        )
    )

    @Test
    fun edit_bad() = edit("edit-problem", EditHostState(HostForm("example.com", "", "70000"), adding = true))

    @Test
    fun jump() = compose.draw("edit-jump") { JumpSheet(servers.map { it.asHost() }, "1", {}, {}) }
}
