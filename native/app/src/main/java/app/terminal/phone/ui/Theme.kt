package app.terminal.phone.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.terminal.phone.LocalGraph
import app.terminal.phone.R
import app.terminal.phone.settings.hexColor

/**
 * The colours of the interface. All of them come from the terminal's, so that the app and what runs
 * in it are one surface, whatever theme the person picks.
 */
data class Palette(
    val background: Color,
    val foreground: Color,
    val card: Color,
    val panel: Color,
    val muted: Color,
    val mutedForeground: Color,
    val border: Color,
    val input: Color,
    val primary: Color,
    val primaryForeground: Color,
    val brand: Color,
    val brandForeground: Color,
    val destructive: Color,
    val destructiveSoft: Color,
    val success: Color,
    val warning: Color,
    val warningSoft: Color,
    /** What hosts without a colour of their own are told apart by. */
    val accents: List<Color>
)

class TerminalColors(val foreground: Color, val background: Color, val ansi: IntArray)

private fun hex(value: String) = hexColor(value) ?: Color.Transparent

@Composable
private fun isDark() = when (LocalGraph.current.settings.appearance) {
    "light" -> false
    "dark" -> true
    else -> isSystemInDarkTheme()
}

@Composable
private fun side() = LocalGraph.current.settings.theme.getJSONObject(if (isDark()) "dark" else "light")

@Composable
fun terminalColors(): TerminalColors {
    val side = side().getJSONObject("terminal")
    return remember(side.toString()) {
        val ansi = side.getJSONArray("colors")
        TerminalColors(
            hex(side.getString("foreground")),
            hex(side.getString("background")),
            IntArray(ANSI) { hex(ansi.getString(it)).toArgb() }
        )
    }
}

private const val ANSI = 16
private const val READABLE = 4.5f

/** How far two colours are apart, from 1 to 21, as WCAG counts it. */
fun contrast(one: Color, other: Color): Float {
    val (dark, light) = listOf(one.luminance(), other.luminance()).sorted()
    return (light + 0.05f) / (dark + 0.05f)
}

/** Whichever of black and white reads best on `fill`. */
fun inkOn(fill: Color) = if (contrast(fill, Color.Black) >= contrast(fill, Color.White)) Color(0xFF0C0E11) else Color.White

/** `color`, moved towards `ink` until it can be read on `on`. */
internal fun readable(color: Color, on: Color, ink: Color): Color {
    var share = 0f
    while (share < 1f) {
        val tried = lerp(color, ink, share)
        if (contrast(tried, on) >= READABLE) return tried
        share += 0.08f
    }
    return ink
}

internal fun paletteFrom(terminal: TerminalColors): Palette {
    val ground = terminal.background
    val ink = readable(terminal.foreground, ground, inkOn(ground))
    fun raised(share: Float) = lerp(ground, ink, share)
    fun ansi(index: Int) = Color(terminal.ansi[index])
    val card = raised(0.055f)
    fun signal(index: Int) = readable(ansi(index), card, ink)
    fun soft(index: Int) = lerp(ground, ansi(index), 0.18f)
    return Palette(
        background = ground,
        foreground = ink,
        card = card,
        panel = ground,
        muted = raised(0.11f),
        mutedForeground = readable(raised(0.5f), card, ink),
        border = raised(0.1f),
        input = raised(0.3f),
        primary = ink,
        primaryForeground = ground,
        brand = ink,
        brandForeground = ground,
        destructive = signal(1),
        destructiveSoft = soft(1),
        success = signal(2),
        warning = signal(3),
        warningSoft = soft(3),
        accents = listOf(1, 3, 2, 6, 4, 5).map(::ansi)
    )
}

val Mono = FontFamily(Font(R.font.jetbrains_nerd, FontWeight.Medium))

/** The type scale, in the phone's own font. What a machine is called or says is in [mono]. Nothing is smaller than 12. */
object Type {
    private fun style(weight: FontWeight, size: Int, line: Int, family: FontFamily = FontFamily.Default) =
        TextStyle(fontFamily = family, fontWeight = weight, fontSize = size.sp, lineHeight = line.sp)
    val title = style(FontWeight.SemiBold, 26, 32)
    val headline = style(FontWeight.SemiBold, 22, 28)
    val heading = style(FontWeight.SemiBold, 17, 22)
    val body = style(FontWeight.Normal, 16, 22)
    val strong = style(FontWeight.Medium, 16, 22)
    val small = style(FontWeight.Normal, 14, 20)
    val label = style(FontWeight.Medium, 14, 20)
    val tiny = style(FontWeight.Normal, 12, 16)
    val mono = style(FontWeight.Medium, 14, 20, Mono)

    /** The name of a machine. */
    val name = style(FontWeight.Medium, 15, 20, Mono)

    /** What stands beside a name, in the same font. */
    val aside = style(FontWeight.Medium, 12, 16, Mono)
}

val LocalPalette = staticCompositionLocalOf<Palette> { error("No theme") }

/** The colors of the theme in use. */
val colors: Palette @Composable get() = LocalPalette.current

@Composable
fun TerminalTheme(content: @Composable () -> Unit) {
    val dark = isDark()
    val terminal = terminalColors()
    val p = remember(terminal) { paletteFrom(terminal) }
    // For the Material parts that are used: dialogs, sheets, fields and switches.
    val base = if (dark) darkColorScheme() else lightColorScheme()
    val scheme = base.copy(
        primary = p.primary, onPrimary = p.primaryForeground, primaryContainer = p.brand, onPrimaryContainer = p.brandForeground,
        secondaryContainer = p.muted, onSecondaryContainer = p.foreground,
        background = p.background, onBackground = p.foreground, surface = p.background, onSurface = p.foreground,
        onSurfaceVariant = p.mutedForeground, surfaceContainerLowest = p.card, surfaceContainerLow = p.card,
        surfaceContainer = p.card, surfaceContainerHigh = p.card, surfaceContainerHighest = p.muted,
        outline = p.input, outlineVariant = p.border, error = p.destructive
    )
    val type = Typography(
        bodyLarge = Type.body,
        bodyMedium = Type.small,
        bodySmall = Type.tiny,
        labelLarge = Type.label,
        titleLarge = Type.headline,
        titleMedium = Type.heading,
        headlineSmall = Type.headline
    )
    CompositionLocalProvider(LocalPalette provides p) { MaterialTheme(colorScheme = scheme, typography = type, content = content) }
}
