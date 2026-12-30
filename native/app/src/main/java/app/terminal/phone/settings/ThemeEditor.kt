package app.terminal.phone.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import org.json.JSONArray
import org.json.JSONObject

private val ANSI = listOf("Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White")
private val HEX = Regex("#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?")

private fun words(key: String) = key.replace(Regex("([A-Z])"), " $1").lowercase().replaceFirstChar { it.uppercase() }

/** A colour of the theme being edited: where it is, and what it is called. */
private class Spot(val part: String, val key: String, val index: Int, val label: String)

private fun JSONObject.colour(mode: String, spot: Spot): String {
    val part = getJSONObject(mode).getJSONObject(spot.part)
    return if (spot.index < 0) part.getString(spot.key) else part.getJSONArray(spot.key).getString(spot.index)
}

private fun JSONObject.withColour(mode: String, spot: Spot, value: String) = JSONObject(toString()).also {
    val part = it.getJSONObject(mode).getJSONObject(spot.part)
    if (spot.index < 0) part.put(spot.key, value) else part.getJSONArray(spot.key).put(spot.index, value)
}

/** Every colour of a theme of one's own. The core checks the whole theme before it is saved. */
@Composable
fun ThemeEditor(id: String, nav: Nav) {
    val graph = LocalGraph.current
    val saved = graph.settings.ownThemes.firstOrNull { it.getString("id") == id } ?: return
    var theme by remember(id) { mutableStateOf(JSONObject(saved.toString())) }
    var mode by remember { mutableStateOf("dark") }
    var spot by remember { mutableStateOf<Spot?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    fun save() {
        try {
            graph.profiles.readTheme(graph.profiles.themeFile(theme.toString()))
            graph.settings.change { settings ->
                val themes = settings.getJSONArray("themes")
                val kept = (0 until themes.length()).map { themes.getJSONObject(it) }.map { if (it.getString("id") == id) theme else it }
                settings.put("themes", JSONArray(kept))
            }
            nav.back()
        } catch (failed: Exception) {
            error = failed.message ?: "That theme can’t be saved."
        }
    }

    Screen("Edit theme", onBack = nav::back, actions = { IconAction(Lucide.Check, "Save theme", ::save) }) {
        error?.let { Notice(it) }
        Field(theme.getString("name"), { theme = JSONObject(theme.toString()).put("name", it) }, "Name")
        Segmented(listOf("dark" to "Dark", "light" to "Light"), mode) { mode = it }
        val terminal = theme.getJSONObject(mode).getJSONObject("terminal")
        val look = theme.getJSONObject(mode).getJSONObject("interface")
        val parts = listOf(
            "Terminal" to terminal.keys().asSequence().filter { it != "colors" }.map { Spot("terminal", it, -1, words(it)) }.toList(),
            "ANSI colours" to (0 until 16).map { Spot("terminal", "colors", it, (if (it < 8) "" else "Bright ") + ANSI[it % 8]) },
            "Interface" to look.keys().asSequence().map { Spot("interface", it, -1, words(it)) }.toList()
        )
        for ((title, spots) in parts) {
            Group(title) {
                spots.forEachIndexed { index, each ->
                    val value = theme.colour(mode, each)
                    ListRow(each.label, value, divider = index > 0, onClick = { spot = each }, trailing = { Swatch(value) })
                }
            }
        }
    }
    spot?.let { at ->
        var value by remember(at) { mutableStateOf(theme.colour(mode, at)) }
        Sheet({ spot = null }) {
            Swatch(value)
            Field(value, { value = it.trim() }, "${at.label}, as #rrggbb")
            ActionButton("Use this colour", {
                theme = theme.withColour(mode, at, value)
                spot = null
            }, enabled = HEX.matches(value))
        }
    }
}

@Composable
private fun Swatch(value: String) {
    val color = if (HEX.matches(value)) Color(android.graphics.Color.parseColor(value.take(7))) else Color.Transparent
    Box(Modifier.size(28.dp).clip(CircleShape).background(color).border(1.dp, colors.border, CircleShape))
}
