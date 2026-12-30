package app.terminal.phone.keys

import android.content.ClipData
import android.content.ClipboardManager
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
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
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.terminal_core.PhoneKey

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class AddKeyTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    /** The core's answer comes from another thread. */
    private fun waitFor(text: String) = compose.waitUntil(5_000) {
        shadowOf(Looper.getMainLooper()).idle()
        compose.onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    }

    private fun show(content: @Composable () -> Unit) =
        compose.setContent { CompositionLocalProvider(LocalGraph provides graph) { TerminalTheme { content() } } }

    @Test
    fun theSameTextTakenTwiceIsAnsweredTwice() {
        val clipboard = ApplicationProvider.getApplicationContext<android.content.Context>()
            .getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("key", "not a key"))
        show { AddKey({}, {}) }
        repeat(2) {
            compose.onNodeWithText("Paste").performClick()
            waitFor("That isn’t a private key")
        }
    }

    @Test
    fun aKeyIsMadeOnThePhone() {
        var made: PhoneKey? = null
        show { AddKey({}, { error("A made key has its own way out") }, onMade = { made = it }) }
        compose.onNodeWithText("Make a new key on this phone").performClick()
        compose.onNodeWithText("Make key").performClick()
        compose.waitUntil(5_000) {
            shadowOf(Looper.getMainLooper()).idle()
            made != null
        }
        val key = checkNotNull(made)
        assertEquals("ssh-ed25519", key.kind)
        assertTrue(key.publicLine.startsWith("ssh-ed25519 "))
        assertTrue(graph.profiles.keys().any { it.path == key.path })
        graph.profiles.removeKey(key.path)
    }

    @Test
    fun pickingWithNoKeysStartsByAddingOne() {
        show { PickKey(null, {}, {}) }
        waitFor("Make a new key on this phone")
    }
}
