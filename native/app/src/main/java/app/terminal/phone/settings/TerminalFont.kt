package app.terminal.phone.settings

import android.content.Context
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.terminal.phone.R
import java.io.File
import java.io.IOException

/**
 * The terminal's font on this phone. It is kept here and not in the synced settings, which name a
 * font that a computer has.
 */
class TerminalFont(private val app: Context) {
    private val saved get() = app.getSharedPreferences("font", Context.MODE_PRIVATE)
    private val own get() = File(app.filesDir, "font")

    var family by mutableStateOf("jetbrains")
        private set
    var bold by mutableStateOf(false)
        private set
    var typeface by mutableStateOf<Typeface>(Typeface.MONOSPACE)
        private set
    val hasOwn get() = own.exists()

    init {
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
        val nerd = Font.Builder(app.resources, R.font.jetbrains_nerd).build()
        val chosen = when {
            family == "system" -> systemMono()
            family == "own" && own.exists() -> fontIn(own)
            else -> null
        }
        val base = Typeface.CustomFallbackBuilder(FontFamily.Builder(chosen ?: nerd).build())
        // Few fonts have the icons that prompts and file lists use, so those come from this one.
        if (chosen != null) base.addCustomFallback(FontFamily.Builder(nerd).build())
        val normal = base.setSystemFallback("monospace").build()
        typeface = if (bold) Typeface.create(normal, Typeface.BOLD) else normal
    }

    private fun fontIn(file: File): Font? = try {
        Font.Builder(file).build()
    } catch (broken: IOException) {
        null
    }

    /** The file behind Android's own monospace, which can only be given a fallback as a file. */
    private fun systemMono(): Font? = SYSTEM_MONO.map { File("/system/fonts", it) }.firstOrNull { it.exists() }?.let(::fontIn)

    private companion object {
        val SYSTEM_MONO = listOf("DroidSansMono.ttf", "RobotoMono-Regular.ttf", "CutiveMono.ttf")
    }
}
