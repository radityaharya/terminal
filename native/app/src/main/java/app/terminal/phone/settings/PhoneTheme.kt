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
        "#e4e8ed",
        "#0c0e11",
        "#2b3440",
        listOf(
            "#1f2329", "#ef6b73", "#7fc98b", "#e5c07b", "#6fa8f5", "#c58af9", "#62c6cf", "#c6ccd4",
            "#6b7380", "#ff8a90", "#9be0a5", "#f4d596", "#92bffb", "#d9adff", "#86dde4", "#ffffff"
        )
    )
    private val light = Side(
        "#2f3142",
        "#f3f5f8",
        "#cfd8ea",
        listOf(
            "#2f3142", "#c8102e", "#2c7a1f", "#96600a", "#1a5fd8", "#7b34d6", "#0f7c83", "#6c6f85",
            "#6c6f85", "#e0304c", "#3a9430", "#b37512", "#3b7bf0", "#9450ea", "#18979f", "#2f3142"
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
