package app.terminal.phone.settings

import android.content.Context
import android.graphics.Typeface
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.terminal.phone.R
import java.io.File

/**
 * The terminal's font on this phone. It is kept here and not in the synced settings, which name a
 * font that a computer has.
 */
object TerminalFont {
    private lateinit var app: Context
    private val saved get() = app.getSharedPreferences("font", Context.MODE_PRIVATE)
    private val own get() = File(app.filesDir, "font")

    var family by mutableStateOf("jetbrains")
        private set
    var bold by mutableStateOf(false)
        private set
    var typeface by mutableStateOf<Typeface>(Typeface.MONOSPACE)
        private set
    val hasOwn get() = own.exists()

    fun load(context: Context) {
        app = context.applicationContext
        family = saved.getString("family", "jetbrains")!!
        bold = saved.getBoolean("bold", false)
        make()
    }

    fun use(family: String, bold: Boolean = this.bold) {
        this.family = family
        this.bold = bold
        saved.edit().putString("family", family).putBoolean("bold", bold).apply()
        make()
    }

    /** Takes a font file the person picked. False when it isn't one. */
    fun take(uri: Uri): Boolean {
        val part = File(app.filesDir, "font.part")
        val good = runCatching {
            app.contentResolver.openInputStream(uri)!!.use { from -> part.outputStream().use { from.copyTo(it) } }
            Typeface.Builder(part).build() != null
        }.getOrDefault(false)
        if (good && part.renameTo(own)) use("own") else part.delete()
        return good
    }

    private fun make() {
        val base = when {
            family == "system" -> Typeface.MONOSPACE
            family == "own" && own.exists() -> runCatching { Typeface.createFromFile(own) }.getOrDefault(Typeface.MONOSPACE)
            else -> app.resources.getFont(R.font.jetbrains_medium)
        }
        typeface = if (bold) Typeface.create(base, Typeface.BOLD) else base
    }
}
