package app.terminal.phone

import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import app.terminal.phone.servers.Saved
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Walks the screens with made-up, awkward data and draws each into build/screens. It runs the real
 * core, so a binding or a settings shape that is wrong fails here. It can't draw the terminal.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class ScreensTest {
    @get:Rule
    val app = createAndroidComposeRule<MainActivity>()

    private fun shot(name: String) {
        app.waitForIdle()
        app.onRoot().captureRoboImage("build/screens/$name.png")
    }

    private fun tap(text: String) {
        app.onAllNodesWithText(text).onLast().performClick()
        app.waitForIdle()
    }

    private fun back() {
        app.onAllNodesWithContentDescription("Back").onFirst().performClick()
        app.waitForIdle()
    }

    private fun tools() {
        app.onNodeWithContentDescription("Tools for build-01").performClick()
        app.waitForIdle()
    }

    @Test
    fun every_screen_opens() {
        shot("01-no-hosts")
        app.runOnUiThread {
            val net = graph.servers
            net.put(Saved(name = "build-01", host = "build-01.invalid", user = "tester", group = "Lab"))
            net.put(
                Saved(
                    name = "a-server-with-a-very-long-name-that-has-to-be-cut-off-somewhere-" + "x".repeat(60),
                    host =
                        "h".repeat(90) + ".invalid",
                    port = 65535,
                    user = "u".repeat(32),
                    group = "Lab"
                )
            )
            net.put(Saved(name = "مخدم 🚀 ‮gnp.exe", host = "192.0.2.10", user = "root"))
        }
        shot("02-hosts")
        tools()
        shot("03-tools")
        // Nothing answers at this address, so these show what a failed login looks like.
        for ((index, tool) in listOf("Files", "Docker", "Monitor", "Zellij", "Ports", "AI").withIndex()) {
            if (index > 0) tools()
            tap(tool)
            app.mainClock.advanceTimeBy(2_000)
            Thread.sleep(1_500)
            shot("1$index-${tool.lowercase()}")
            back()
        }
        tools()
        tap("Edit")
        shot("20-edit")
        back()
        app.onNodeWithContentDescription("Add a host").performClick()
        app.waitForIdle()
        app.onNodeWithContentDescription("Address").performTextInput("ssh tester@192.0.2.20 -p 2222")
        app.waitForIdle()
        shot("21-add")
        app.onNodeWithText("Save").performClick()
        app.waitUntil(5_000) { graph.servers.all.any { it.host == "192.0.2.20" && it.port == 2222 } }
        app.waitForIdle()
        app.onNodeWithContentDescription("Search or user@host").performTextInput("tester@")
        shot("22-search")
        app.onNodeWithContentDescription("Clear").performClick()
        app.waitForIdle()
        tap("Settings")
        shot("04-settings")
        tap("Themes")
        shot("05-themes")
        app.onAllNodesWithText("Default").onLast().performTouchInput { longClick() }
        tap("Make a copy to edit")
        shot("05b-theme-editor")
        app.onAllNodesWithContentDescription("Save theme").onFirst().performClick()
        app.waitForIdle()
        back()
        tap("Sync")
        shot("06-sync")
        back()
        tap("Sessions")
        shot("07-sessions")
        app.runOnUiThread { graph.settings.set("appearance", "light") }
        shot("08-light")
        tap("Hosts")
        shot("09-hosts-light")
    }
}
