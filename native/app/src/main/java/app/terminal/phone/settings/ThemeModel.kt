package app.terminal.phone.settings

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import app.terminal.phone.ui.TerminalColors
import org.json.JSONObject

/** What one side, `dark` or `light`, of a theme gives the terminal. */
data class ThemeLook(val terminal: TerminalColors, val cursor: Color, val selection: Color)

/** A colour the core should have refused shows as clear rather than stopping the app. */
private fun colour(value: String) = hexColor(value) ?: Color.Transparent

fun JSONObject.look(side: String): ThemeLook {
    val terminal = getJSONObject(side).getJSONObject("terminal")
    val ansi = terminal.getJSONArray("colors")
    return ThemeLook(
        TerminalColors(
            colour(terminal.getString("foreground")),
            colour(terminal.getString("background")),
            IntArray(16) { colour(ansi.getString(it)).toArgb() }
        ),
        colour(terminal.getString("cursor")),
        colour(terminal.getString("selection"))
    )
}

/** A colour of a theme: where it is in the file, and what people call it. */
data class Spot(val part: String, val key: String, val index: Int, val label: String)

private val ANSI = listOf("Black", "Red", "Green", "Yellow", "Blue", "Magenta", "Cyan", "White")

private fun words(key: String) = key.replace(Regex("([A-Z])"), " $1").lowercase().replaceFirstChar { it.uppercase() }

/** Every colour of one side of a theme, in the groups the editor shows. */
fun JSONObject.spots(side: String): List<Pair<String, List<Spot>>> {
    val terminal = getJSONObject(side).getJSONObject("terminal")
    val app = getJSONObject(side).getJSONObject("interface")
    return listOf(
        "Terminal" to terminal.keys().asSequence().filter { it != "colors" }.map { Spot("terminal", it, -1, words(it)) }.toList(),
        "ANSI colours" to
            (0 until 16).map { Spot("terminal", "colors", it, if (it < 8) ANSI[it] else "Bright " + ANSI[it % 8].lowercase()) },
        "App" to app.keys().asSequence().map { Spot("interface", it, -1, words(it)) }.toList()
    )
}

fun JSONObject.colour(side: String, spot: Spot): String {
    val part = getJSONObject(side).getJSONObject(spot.part)
    return if (spot.index < 0) part.getString(spot.key) else part.getJSONArray(spot.key).getString(spot.index)
}

/** A copy with one colour changed. */
fun JSONObject.withColour(side: String, spot: Spot, value: String) = JSONObject(toString()).also {
    val part = it.getJSONObject(side).getJSONObject(spot.part)
    if (spot.index < 0) part.put(spot.key, value) else part.getJSONArray(spot.key).put(spot.index, value)
}

private const val LONGEST_NAME = 60

/** Characters that can’t be seen, or that turn the text around them. The core refuses them. */
private fun unseen(char: Char) =
    char.isISOControl() || char in '\u200b'..'\u200f' || char in '\u2028'..'\u202e' || char in '\u2060'..'\u2069' || char == '\ufeff'

/** What the core would refuse in a theme’s name, said at its field before saving. */
fun themeNameProblem(name: String): String? = when {
    name.isBlank() -> "Give the theme a name."
    name.codePointCount(0, name.length) > LONGEST_NAME -> "Use $LONGEST_NAME characters or fewer."
    name.any(::unseen) -> "The name has an invisible character. Type it again."
    else -> null
}
