package app.terminal.phone.settings

import org.json.JSONArray
import org.json.JSONObject

/**
 * The terminal colours of the theme that comes with the app. The computer's are made for a window
 * among others; here they fill the whole screen and colour the interface too.
 */
object PhoneTheme {
    private class Side(val foreground: String, val background: String, val selection: String, val ansi: List<String>)

    private val dark = Side(
        "#eae8e3",
        "#17181a",
        "#33363b",
        listOf(
            "#232528", "#e68c8a", "#9abf89", "#d2b678", "#8db2e0", "#b9a3da", "#85bfbc", "#c9c7c1",
            "#8a8985", "#f0a5a2", "#b2d3a2", "#e3cb93", "#a8c7ec", "#cdbbe8", "#a0d3d0", "#ffffff"
        )
    )
    private val light = Side(
        "#1d1d1b",
        "#f7f7f5",
        "#d5dcea",
        listOf(
            "#1d1d1b", "#a52934", "#396126", "#6e5200", "#285999", "#634298", "#1c605e", "#62625e",
            "#62625e", "#b93542", "#457031", "#7a5c00", "#3366a8", "#7350a8", "#24706d", "#1d1d1b"
        )
    )

    fun paint(theme: JSONObject) {
        for ((name, side) in listOf("dark" to dark, "light" to light)) {
            theme.getJSONObject(name).getJSONObject("terminal")
                .put("foreground", side.foreground).put("background", side.background)
                .put("cursor", side.foreground).put("cursorText", side.background)
                .put("selection", side.selection).put("colors", JSONArray(side.ansi))
        }
    }
}
