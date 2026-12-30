package app.terminal.phone.terminal

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.Tab
import app.terminal.phone.TabBar
import app.terminal.phone.draw
import app.terminal.phone.ports.OpenPort
import app.terminal.phone.servers.Host
import app.terminal.phone.ui.terminalColors
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class SessionListScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun draw(name: String, state: SessionListState) = compose.draw(name) { SessionListContent(state, terminalColors()) }

    @Test
    fun open() = draw(
        "sessions-filled",
        SessionListState(
            sessions = listOf(
                SessionCard(
                    "1",
                    "web-01",
                    "deploy@192.0.2.11",
                    color = "#e95420",
                    lines = listOf(
                        "deploy@web-01:~$ docker ps --format '{{.Names}}'",
                        "api",
                        "worker-with-a-very-long-name-that-does-not-fit-on-one-line-of-a-phone",
                        "deploy@web-01:~$"
                    )
                ),
                SessionCard("2", "nas", "noor@nas.example.com", status = Status.Connecting, note = "Logging in…"),
                SessionCard(
                    "3",
                    "build",
                    "ci@192.0.2.40",
                    "terminal",
                    status = Status.Over,
                    lines = listOf("ci@build:~$ exit", "logout"),
                    note = "The shell ended."
                )
            ),
            ports = listOf(HostPort("1", "web-01", OpenPort(3000, 41233)), HostPort("2", "nas", OpenPort(8080, 38001)))
        )
    )

    @Test
    fun nothing_with_recent() = draw(
        "sessions-empty",
        SessionListState(recent = listOf(Host("1", "web-01", "deploy@192.0.2.11"), Host("5", "nas", "noor@nas.example.com")))
    )

    @Test
    fun tabs() = compose.draw("sessions-tabs") { TabBar(Tab.Sessions, 3) {} }

    @Test
    fun nothing() = draw("sessions-none", SessionListState())

    @Test
    fun glimpse_is_the_last_lines_with_something_on_them() {
        val transcript = Transcript(100)
        transcript.add("one\ntwo\n\nthree\nfour\n\n$ ".toByteArray())
        assertEquals(listOf("two", "three", "four", "$ "), glimpse(transcript))
    }
}
