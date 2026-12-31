package app.terminal.phone.terminal

import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import app.terminal.phone.PHONE
import app.terminal.phone.connection.LoginSheet
import app.terminal.phone.connection.Prompt
import app.terminal.phone.draw
import app.terminal.phone.servers.Mark
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.terminalColors
import java.util.concurrent.CompletableFuture
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

private const val OUTPUT = "deploy@web-01:~$ uptime\n 12:31:04 up 41 days\ndeploy@web-01:~$ "

/** What is around the terminal. The terminal itself needs a device, so plain text stands in for it. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class TerminalScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val tabs = listOf(
        TerminalTab("a", "web-01", Status.Connected, Mark.of("web-01")),
        TerminalTab("b", "a-server-with-a-very-long-name", Status.Connected, Mark.of("a-server-with-a-very-long-name")),
        TerminalTab("c", "db-01", Status.Over, Mark.of("db-01"))
    )
    private val servers = List(9) { Saved(id = "$it", name = "node-0$it", host = "192.0.2.1$it", user = "deploy") }

    @Composable
    private fun Stage(tabs: List<TerminalTab>, panel: Boolean = false, latched: Boolean = false, over: (@Composable () -> Unit)? = null) {
        val look = terminalColors()
        Column(Modifier.fillMaxSize()) {
            TerminalTabs(tabs, "a", {}, {}, {}, {})
            Box(Modifier.weight(1f).fillMaxSize().background(look.background)) {
                Text(
                    "deploy@web-01:~$ uptime\n 12:31:04 up 41 days\ndeploy@web-01:~$ ",
                    Modifier.padding(6.dp),
                    style = Type.mono,
                    color = look.foreground
                )
                if (over != null) Box(Modifier.align(Alignment.BottomCenter)) { over() }
            }
            if (over == null) {
                KeyBar({ latched && it == KeyAction.LatchCtrl }, panel, {}, {})
                if (panel) Box(Modifier.height(320.dp)) { KeyPanel({}) }
            }
        }
    }

    @Test
    fun one_terminal() = compose.draw("terminal-one") { Stage(tabs.take(1)) }

    @Test
    fun many_with_ctrl_held() = compose.draw("terminal-many") { Stage(tabs, latched = true) }

    @Test
    fun more_keys() = compose.draw("terminal-panel") { Stage(tabs, panel = true) }

    @Test
    fun connecting() = compose.draw("terminal-connecting") {
        ConnectingPane(Mark.of("web-01"), "deploy@192.0.2.10", listOf("Connecting…", "Logging in…"), {})
    }

    @Test
    fun lost() = compose.draw("terminal-lost") { Stage(tabs) { Ending("The connection was lost.", Remedy.Reconnect, EndedActions()) } }

    @Test
    fun refused() = compose.draw("terminal-refused") {
        Stage(tabs) {
            val why = "deploy@192.0.2.10: permission denied (publickey). There is no SSH key on this phone to log in with."
            Ending(why, Remedy.AddKey, EndedActions())
        }
    }

    @Test
    fun key_unknown_to_the_server() = compose.draw("terminal-key-refused") {
        Stage(tabs) {
            Ending(
                "deploy@192.0.2.10: permission denied (publickey). The server didn’t accept my-phone.",
                Remedy.InstallKey,
                EndedActions()
            )
        }
    }

    @Test
    fun menu() = compose.draw("terminal-menu") {
        TerminalMenu(Mark.of("web-01"), "web-01", "deploy@192.0.2.10 · Connected", {}, {}, {}, {}, {})
    }

    @Test
    fun new_terminal() = compose.draw("terminal-new") { NewTerminalSheet(servers[0], servers, {}, {}) }

    @Test
    fun password() = compose.draw("login-password") {
        LoginSheet(Prompt("", "deploy@192.0.2.10’s password:", Prompt.Kind.Password, CompletableFuture()))
    }

    @Test
    fun password_again() = compose.draw("login-again") {
        LoginSheet(
            Prompt(
                "",
                "deploy@192.0.2.10’s password:",
                Prompt.Kind.Password,
                CompletableFuture(),
                "The one remembered on this phone didn’t work."
            )
        )
    }

    @Test
    fun trust() = compose.draw("login-trust") {
        val text = "192.0.2.10 isn’t a known server.\nIts ssh-ed25519 key is SHA256:htWAE9rQd0JKk4xlK0HZBrmv+kgazG4sTalgWeBUm/w.\n" +
            "Connect and remember it? (yes/no) "
        LoginSheet(Prompt("", text, Prompt.Kind.Trust, CompletableFuture()))
    }

    @Test
    fun a_slide_on_the_arrows_goes_where_the_thumb_goes() {
        assertEquals(null, slideOf(Offset(5f, -5f), 13f))
        assertEquals("←" to 1, slideOf(Offset(-20f, 3f), 13f)?.let { it.key.label to it.times })
        assertEquals("↓" to 1, slideOf(Offset(3f, 20f), 13f)?.let { it.key.label to it.times })
        val fast = slideOf(Offset(3f, -50f), 13f)!!
        assertEquals("a fast one loses no steps", "↑" to 3, fast.key.label to fast.times)
        assertEquals("the rest is kept for the next", Offset(3f, -39f), fast.used)
    }
}
