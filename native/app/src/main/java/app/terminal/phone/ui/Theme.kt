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
import androidx.compose.ui.graphics.colorspace.ColorSpaces
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.terminal.phone.LocalGraph
import app.terminal.phone.R
import app.terminal.phone.settings.hexColor
import kotlin.math.hypot

/**
 * The colours of the interface. All of them come from the terminal's, so that the app and what runs
 * in it are one surface, whatever theme the person picks.
 */
data class Palette(
    val background: Color,
    val foreground: Color,
    /** The few things with an edge, and sheets. */
    val card: Color,
    /** Behind the keys, where Android's keyboard is. */
    val panel: Color,
    val key: Color,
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

private const val DARK_LIGHTNESS = 0.77f
private const val LIGHT_LIGHTNESS = 0.47f

/** Dark letters on a light ground need more colour to show any. */
private const val DARK_CHROMA = 0.105f
private const val LIGHT_CHROMA = 0.15f

/**
 * `color` as loud as the others beside it: its hue stays, its lightness and strength are the same for
 * all. Whatever colours hosts were given on the computer, a list of them reads as one family.
 */
internal fun toned(color: Color, onDark: Boolean): Color {
    val lab = color.convert(ColorSpaces.Oklab)
    val chroma = hypot(lab.green, lab.blue)
    val most = if (onDark) DARK_CHROMA else LIGHT_CHROMA
    val scale = if (chroma > most) most / chroma else 1f
    val lightness = if (onDark) DARK_LIGHTNESS else LIGHT_LIGHTNESS
    return Color(lightness, lab.green * scale, lab.blue * scale, 1f, ColorSpaces.Oklab).convert(ColorSpaces.Srgb)
}

internal fun paletteFrom(terminal: TerminalColors): Palette {
    val ground = terminal.background
    val dark = ground.luminance() < 0.4f
    val ink = readable(terminal.foreground, ground, inkOn(ground))
    fun raised(share: Float) = lerp(ground, ink, share)
    fun ansi(index: Int) = toned(Color(terminal.ansi[index]), dark)
    val card = if (dark) raised(0.035f) else lerp(ground, Color.White, 0.9f)
    fun signal(index: Int) = readable(ansi(index), raised(0.1f), ink)
    fun soft(index: Int) = lerp(ground, ansi(index), 0.18f)
    return Palette(
        background = ground,
        foreground = ink,
        card = card,
        panel = if (dark) lerp(ground, Color.Black, 0.28f) else raised(0.12f),
        key = if (dark) raised(0.085f) else Color.White,
        muted = raised(0.08f),
        mutedForeground = readable(raised(0.62f), raised(0.12f), ink),
        border = raised(0.12f),
        input = raised(0.35f),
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

/** Drawn so that no two letters are taken for each other: a 0 is not an O and a 1 is not an l, which is what names of servers are full of. */
@OptIn(ExperimentalTextApi::class)
private val Sans = FontFamily(
    listOf(FontWeight.Normal, FontWeight.Medium, FontWeight.SemiBold, FontWeight.Bold).map {
        Font(R.font.atkinson_next, it, variationSettings = FontVariation.Settings(FontVariation.weight(it.weight)))
    }
)

/** The type scale. Only what a terminal says, or what is typed to one, is in [mono]. Nothing is smaller than 13. */
object Type {
    private fun style(weight: FontWeight, size: Int, line: Int, family: FontFamily = Sans) =
        TextStyle(fontFamily = family, fontWeight = weight, fontSize = size.sp, lineHeight = line.sp)
    val title = style(FontWeight.SemiBold, 26, 32)
    val headline = style(FontWeight.SemiBold, 21, 26)
    val heading = style(FontWeight.SemiBold, 17, 24)
    val body = style(FontWeight.Normal, 17, 24)
    val strong = style(FontWeight.Medium, 17, 24)
    val small = style(FontWeight.Normal, 15, 20)
    val label = style(FontWeight.Medium, 15, 20)
    val tiny = style(FontWeight.Normal, 13, 16)
    val mono = style(FontWeight.Medium, 14, 20, Mono)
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
