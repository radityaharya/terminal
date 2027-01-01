package app.terminal.phone.settings

import androidx.compose.ui.graphics.Color

private val HEX = Regex("#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?")

/** A colour as theme files write it, `#rrggbb` or `#rrggbbaa`. Null when it is neither. */
fun hexColor(value: String): Color? {
    val (rgb, alpha) = HEX.matchEntire(value)?.destructured ?: return null
    return Color((alpha.ifEmpty { "ff" } + rgb).toLong(16))
}

/** The other way round. An opaque colour has no alpha digits. */
fun hexText(red: Int, green: Int, blue: Int, alpha: Int = 255): String {
    val rgb = "#%02x%02x%02x".format(red, green, blue)
    return if (alpha == 255) rgb else rgb + "%02x".format(alpha)
}
