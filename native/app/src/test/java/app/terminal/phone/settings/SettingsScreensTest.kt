package app.terminal.phone.settings

import android.graphics.Typeface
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
class SettingsScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val style = TerminalStyle(Typeface.MONOSPACE, 13, "block", false)

    @Test
    fun filled() = compose.draw("settings-filled") {
        SettingsContent(SettingsState(3, "Synced 2 minutes ago", theme = "Default", style = style), "0.3.1", SettingsActions())
    }

    @Test
    fun large_text() = compose.draw("settings-large-text") {
        SettingsContent(SettingsState(1, theme = "Default", style = TerminalStyle(Typeface.MONOSPACE, 48)), "0.3.1", SettingsActions())
    }

    @Test
    @Config(qualifiers = "w393dp-h1700dp-420dpi")
    fun whole() = compose.draw("settings-whole") {
        SettingsContent(
            SettingsState(
                keys = 0,
                sync = "Cloudflare refused the token. Enter a new one.",
                syncTrouble = true,
                theme = "A theme with a very long name that goes on and on مظهر",
                font = "own",
                hasOwnFont = true,
                style = TerminalStyle(Typeface.MONOSPACE, 18, "underline", false),
                scrollback = 5_000,
                fontProblem = "That file isn’t a font. Choose a .ttf or .otf file."
            ),
            "0.3.1",
            SettingsActions()
        )
    }
}
