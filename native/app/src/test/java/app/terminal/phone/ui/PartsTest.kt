package app.terminal.phone.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Server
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
        Screen("Parts", fab = { Fab(Lucide.Plus, "Add", {}) }) {
            SearchBar("", {}, "Search or ssh user@host")
            Chips(listOf("all" to "All", "work" to "Work", "home" to "Home"), "all", {})
            Group("Rows") {
                ListRow("web-01", "deploy@192.0.2.10", Lucide.Server, divider = false, tile = true, onClick = {
                }, trailing = { Badge("Running", Tone.Good) })
                ListRow("db-01", "deploy@192.0.2.11", Lucide.Server, tile = true, onClick = {})
            }
            Field("deploy", {}, "User", exact = true)
            Field("secret", {}, "Password", secret = true)
            ActionButton("Connect", {}, icon = Lucide.Plus)
            Skeleton(2)
        }
    }
}
