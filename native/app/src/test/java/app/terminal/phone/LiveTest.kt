package app.terminal.phone

import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import app.terminal.phone.servers.Saved
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import org.junit.Assume.assumeNotNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The server tools against a real ssh server made for the test: set SSH_TEST_KEY to a private key
 * that its user `tester` accepts on 127.0.0.1:2222. Skipped without it.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class LiveTest {
    @get:Rule
    val app = createAndroidComposeRule<MainActivity>()

    private fun shot(name: String) {
        app.waitForIdle()
        app.onRoot().captureRoboImage("build/screens/$name.png")
    }

    /** Waits, in real time, for something that answers from the server. */
    private fun await(text: String) {
        try {
            app.waitUntil(20_000) {
                Thread.sleep(50)
                app.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
            }
        } catch (late: Throwable) {
            app.onRoot().captureRoboImage("build/screens/failed.png")
            throw late
        }
    }

    private fun tap(text: String) {
        await(text)
        app.onAllNodesWithText(text, substring = true).onLast().performClick()
    }

    private fun back() {
        app.onAllNodesWithContentDescription("Back").onFirst().performClick()
        app.waitForIdle()
    }

    @Test
    fun tools_show_what_the_server_has() {
        val key = System.getenv("SSH_TEST_KEY")
        assumeNotNull(key)
        app.runOnUiThread {
            val server = Saved(name = "live", host = "127.0.0.1", port = 2222, user = "tester")
            graph.servers.put(server)
            graph.profiles.chooseServerKey(server.id, graph.profiles.addKey("live", File(key!!).readText(), null).path)
        }
        tap("live")
        tap("Files")
        tap("Trust")
        await("project")
        shot("30-files")
        tap("project")
        tap("README.md")
        await("made-up")
        shot("31-markdown")
        back()
        tap("src")
        tap("main.rs")
        await("println")
        shot("31b-source")
        back()
        back()
        tap("Monitor")
        await("Processor")
        shot("32-monitor")
        tap("Processes")
        await("sshd")
        shot("32b-processes")
        back()
        tap("Docker")
        app.waitUntil(20_000) {
            Thread.sleep(50)
            app.onAllNodesWithText("docker", substring = true, ignoreCase = true).fetchSemanticsNodes().size > 1
        }
        shot("33-docker-missing")
        back()
        tap("Zellij")
        app.mainClock.advanceTimeBy(1_000)
        Thread.sleep(2_000)
        shot("34-zellij")
        back()
        tap("Ports")
        Thread.sleep(2_000)
        shot("35-ports")
        back()
        // With the real program. Nothing is asked of any model. One older than the app was made for,
        // which is what the public package still is, is turned away.
        tap("OpenCode")
        await("/home/tester")
        tap("Start there")
        await("is too old")
        shot("36-opencode")
    }
}
