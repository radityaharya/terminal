package app.terminal.phone.sync

import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.navigation.NavHostController
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.PHONE
import app.terminal.phone.graph
import app.terminal.phone.servers.HostMemory
import app.terminal.phone.ui.TerminalTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The screen with its view model over the real core, to see that state arrives. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class SyncLiveScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @Test
    fun setup_is_offered_while_sync_is_off() {
        compose.setContent {
            CompositionLocalProvider(LocalGraph provides graph) {
                TerminalTheme { SyncScreen(Nav(NavHostController(compose.activity), graph, HostMemory(compose.activity))) }
            }
        }
        compose.waitUntil(10_000) { compose.onAllNodesWithText("Scan QR code").fetchSemanticsNodes().isNotEmpty() }
    }
}
