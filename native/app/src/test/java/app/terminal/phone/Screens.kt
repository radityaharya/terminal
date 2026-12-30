package app.terminal.phone

import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.onLast
import androidx.test.core.app.ApplicationProvider
import app.terminal.phone.ui.TerminalTheme
import app.terminal.phone.ui.colors
import com.github.takahirom.roborazzi.captureRoboImage

/** What the tests make phones of: a common size, with the screen's own density. */
const val PHONE = "w393dp-h852dp-420dpi"

val graph: AppGraph get() = ApplicationProvider.getApplicationContext<TerminalApp>().graph

/**
 * Draws `content` in the app's theme into build/screens/`name`-dark.png and `name`-light.png.
 * Sheets are windows of their own, so the topmost one is what is drawn.
 */
fun AndroidComposeTestRule<*, out ComponentActivity>.draw(name: String, content: @Composable () -> Unit) {
    setContent {
        CompositionLocalProvider(LocalGraph provides graph) {
            TerminalTheme { Box(Modifier.fillMaxSize().background(colors.background)) { content() } }
        }
    }
    for (next in listOf("dark", "light")) {
        runOnUiThread { graph.settings.set("appearance", next) }
        waitForIdle()
        mainClock.advanceTimeBy(1_000)
        waitForIdle()
        onAllNodes(isRoot()).onLast().captureRoboImage("build/screens/$name-$next.png")
    }
}
