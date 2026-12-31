package app.terminal.phone.zellij

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.terminal_core.ZellijList
import uniffi.terminal_core.ZellijSession

private val SESSIONS = listOf(
    ZellijSession("main", false, 2u, "2days 3h 5m 1s"),
    ZellijSession("deploy", false, 0u, "3h 2m"),
    ZellijSession("a-session-with-a-very-long-name-for-the-migration-of-the-old-database", false, 1u, "12s"),
    ZellijSession("تجربة", true, null, "1day 2h"),
    ZellijSession("session-1", true, null, "3months 1day")
)

private val LIST = ZellijList("/usr/bin/zellij", "0.43.1", false, SESSIONS)

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class ZellijScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun zellij(name: String, state: ZellijState, typed: String = "") =
        compose.draw("zellij-$name") { ZellijContent(state, typed = typed) }

    private val ready = ZellijState("web-01", Zellij.Ready(LIST))

    @Test
    fun filled() = zellij("filled", ready)

    @Test
    fun empty() = zellij("empty", ready.copy(zellij = Zellij.Ready(ZellijList("/usr/bin/zellij", "0.43.1", false, emptyList()))))

    @Test
    fun loading() = zellij("loading", ZellijState("web-01"))

    @Test
    fun failed() = zellij("failed", ZellijState("web-01", Zellij.Failed("Couldn’t connect to 192.0.2.10: the server took too long.")))

    @Test
    fun missing() = zellij("missing", ZellijState("web-01", Zellij.Missing))

    @Test
    fun old() = zellij("old", ZellijState("web-01", Zellij.TooOld("0.31.0")))

    @Test
    fun busy() = zellij("busy", ready.copy(busy = "Saving and ending main…", problem = "“deploy” has ended already."))

    @Test
    fun naming() = zellij("naming", ready, "main")

    @Test
    fun more() = zellij("sheet-more", ready.copy(sheet = ZellijSheet.More(SESSIONS[0])))

    @Test
    fun end() = zellij("sheet-end", ready.copy(sheet = ZellijSheet.End(SESSIONS[0])))

    @Test
    fun ages() {
        assertEquals("2 days", ageText("2days 3h 5m 1s"))
        assertEquals("5 min", ageText("5m 2s"))
        assertEquals("1 day", ageText("1day"))
        assertEquals(null, ageText(""))
        assertEquals("2d", shortAge("2days 3h 5m 1s"))
        assertEquals("3mo", shortAge("3months 1day"))
        assertEquals("5m", shortAge("5m 2s"))
        assertEquals("session-2", freeName(listOf("session-1")))
    }
}
