package app.terminal.phone.ui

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

/** The shared parts side by side, to judge them together. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class PartsTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun parts() = compose.draw("ui-parts") {
        Screen("Parts") {
            SearchBar("", {}, "Search or ssh user@host")
            Chips(listOf("all" to "All", "work" to "Work", "home" to "Home"), "all", {})
            Group("Rows") {
                ListRow("web", value = "shop/web:2.4.1", since = "3d", dot = Dot(Tone.Good.ink(), "Running"), onClick = {})
                ListRow("worker", value = "Unhealthy", subtitleColor = Tone.Bad.ink(), dot = Dot(Tone.Bad.ink(), "Unhealthy"))
                SwitchRow("Bold text", true) {}
            }
            LineField("deploy", {}, "User")
            Fact("Image", "registry.example.com/shop/web:2.4.1")
            Field("secret", {}, "Password", secret = true)
            ActionButton("Connect", {})
            Skeleton(2)
        }
    }
}
