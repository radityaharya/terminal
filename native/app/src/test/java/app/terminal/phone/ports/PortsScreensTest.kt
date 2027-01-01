package app.terminal.phone.ports

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class PortsScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun ports(name: String, state: PortsState, typed: String = "") = compose.draw("ports-$name") {
        PortsContent(state, typed = typed)
    }

    @Test
    fun empty() = ports("empty", PortsState("web-01"))

    @Test
    fun open() = ports("open", PortsState("web-01", listOf(OpenPort(3000, 40121), OpenPort(5432, 40122)), listOf(9090, 3000)))

    @Test
    fun opening() = ports("opening", PortsState("web-01", recent = listOf(9090), opening = 9090))

    @Test
    fun failed() = ports(
        "failed",
        PortsState(
            "a-server-with-a-very-long-name-that-goes-on-and-on.internal.example.com",
            problem = PortProblem(3000, "Nothing answers on port 3000 of this server. Start your program there, then try again.")
        ),
        typed = "99999"
    )
}
