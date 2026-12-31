package app.terminal.phone.settings

import android.graphics.Typeface
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import app.terminal.phone.graph
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class ThemesScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val default get() = JSONObject(graph.profiles.defaultTheme()).also(PhoneTheme::paint)

    private fun theme(id: String, name: String, background: String, green: String, inUse: Boolean = false): ThemeItem {
        val json = default
        for (side in listOf("dark", "light")) {
            val terminal = json.getJSONObject(side).getJSONObject("terminal")
            terminal.put("background", background)
            terminal.getJSONArray("colors").put(2, green)
        }
        return ThemeItem(id, name, id == "default", inUse, json.look("dark"), json.look("light"))
    }

    private fun themes() = listOf(
        ThemeItem("default", "Default", true, true, default.look("dark"), default.look("light")),
        theme("a", "Midnight", "#0b1021", "#8bd5a0"),
        theme("b", "A theme with a very long name that has to be cut off somewhere", "#1d2021", "#b8bb26"),
        theme("c", "مظهر الليل", "#002b36", "#859900")
    )

    @Test
    fun filled() = compose.draw("themes-filled") {
        ThemesContent(ThemesState(themes()), true, {}, {}, {}, {}, {})
    }

    @Test
    fun failed() = compose.draw("themes-failed") {
        ThemesContent(ThemesState(themes().take(1), "That file is too large to be a theme."), false, {}, {}, {}, {}, {})
    }

    @Test
    fun menu() = compose.draw("themes-menu") {
        ThemeMenu(themes()[1], {}, {}, {}, {}, {})
    }

    private fun editing(changed: Boolean, name: String = "Midnight"): EditorState.Editing {
        val json = default
        val groups = json.spots("dark").map { (title, spots) -> title to spots.map { SpotColour(it, json.colour("dark", it)) } }
        return EditorState.Editing(name, "dark", json.look("dark"), groups, changed, TerminalStyle(Typeface.MONOSPACE))
    }

    @Test
    fun editor() = compose.draw("theme-editor") {
        ThemeEditorContent(editing(false), {}, {}, {}, {}, {})
    }

    @Test
    fun editor_unnamed() = compose.draw("theme-editor-unnamed") {
        ThemeEditorContent(editing(true, ""), {}, {}, {}, {}, {})
    }

    @Test
    fun colour() = compose.draw("theme-colour") {
        ColorSheet("Bright blue", "#7aa2f7", listOf("#15161e", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff"), {}, {})
    }

    @Test
    fun names() {
        assertEquals(null, themeNameProblem("Midnight مظهر"))
        assertEquals("Give the theme a name.", themeNameProblem("  "))
        assertEquals("Use 60 characters or fewer.", themeNameProblem("x".repeat(61)))
        assertEquals("The name has an invisible character. Type it again.", themeNameProblem("a\u202eb"))
    }

    @Test
    fun hex() {
        assertEquals(Color(0x80112233), hexColor("#11223380"))
        assertEquals(null, hexColor("#12345"))
        assertEquals("#0a0b0c", hexText(10, 11, 12))
        assertEquals("#0a0b0c80", hexText(10, 11, 12, 128))
    }
}
