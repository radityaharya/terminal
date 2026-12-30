package app.terminal.phone.keys

import android.content.ClipData
import android.content.ClipboardManager
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import app.terminal.phone.LocalGraph
import app.terminal.phone.PHONE
import app.terminal.phone.graph
import app.terminal.phone.ui.TerminalTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class AddKeyTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    /** The core's answer comes from another thread. */
    private fun waitForVerdict() = compose.waitUntil(5_000) {
        shadowOf(Looper.getMainLooper()).idle()
        compose.onAllNodesWithText("private key", substring = true).fetchSemanticsNodes().size > 1
    }

    @Test
    fun theSameTextTakenTwiceIsAnsweredTwice() {
        val clipboard = ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("key", "not a key"))
        compose.setContent { CompositionLocalProvider(LocalGraph provides graph) { TerminalTheme { AddKey({}, {}) } } }
        repeat(2) {
            compose.onNodeWithText("Paste").performClick()
            waitForVerdict()
        }
    }
}
