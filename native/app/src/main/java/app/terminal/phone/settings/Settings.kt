package app.terminal.phone.settings

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.terminal.phone.servers.Servers
import org.json.JSONObject
import uniffi.terminal_core.Profiles

/** The desktop's settings, in the same shape, so that sync carries them between the two. */
object Settings {
    private lateinit var library: Profiles
    private lateinit var servers: Servers
    var now by mutableStateOf(JSONObject())
        private set
    lateinit var defaultTheme: JSONObject
        private set

    fun load(library: Profiles, servers: Servers) {
        this.library = library
        this.servers = servers
        defaultTheme = JSONObject(library.defaultTheme())
        show(library.settings())
    }

    /** What is saved has changed, here or through sync. */
    fun show(json: String) {
        now = JSONObject(json)
        servers.read(now)
    }

    /** Changes a copy and saves what differs. */
    fun change(edit: (JSONObject) -> Unit) {
        val before = now.toString()
        val after = JSONObject(before).also(edit)
        show(library.saveSettings(before, after.toString()))
    }

    fun set(key: String, value: Any) = change { it.put(key, value) }

    val appearance get() = now.optString("appearance", "system")
    val fontSize get() = now.optDouble("fontSize", 13.0).toFloat()
    val scrollback get() = now.optInt("scrollbackLines", 10_000)
    val cursorStyle get() = now.optString("cursorStyle", "bar")
    val cursorBlink get() = now.optBoolean("cursorBlink", true)

    val themes: List<JSONObject>
        get() {
            val own = now.optJSONArray("themes") ?: return listOf(defaultTheme)
            return listOf(defaultTheme) + (0 until own.length()).map { own.getJSONObject(it) }
        }

    val theme get() = themes.firstOrNull { it.getString("id") == now.optString("theme") } ?: defaultTheme
}
