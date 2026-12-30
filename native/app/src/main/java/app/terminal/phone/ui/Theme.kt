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
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.terminal.phone.LocalGraph
import app.terminal.phone.R
import app.terminal.phone.settings.hexColor

// The language of command-center's DESIGN.md.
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
    val warningSoft: Color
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
            IntArray(16) {
                hex(ansi.getString(it)).toArgb()
            }
        )
    }
}

@Composable
private fun palette(): Palette {
    val side = side().getJSONObject("interface")
    val dark = isDark()
    return remember(side.toString(), dark) {
        fun of(name: String) = hex(side.getString(name))
        val destructive = of("destructiveText")
        Palette(
            of("background"), of("foreground"), of("card"), of("panel"), of("muted"),
            of("mutedForeground"), of("border"), of("input"), of("primary"), of("primaryForeground"),
            of("brand"), of("brandForeground"), destructive, destructive.copy(alpha = 0.16f).compositeOver(of("background")),
            of("success"), if (dark) Color(0xFFF5C460) else Color(0xFF8A5A00), if (dark) Color(0xFF3A2E10) else Color(0xFFFBEBC5)
        )
    }
}

val Display = FontFamily(Font(R.font.bricolage_bold, FontWeight.Bold))
val Sans = FontFamily(
    Font(R.font.instrument_regular, FontWeight.Normal),
    Font(R.font.instrument_medium, FontWeight.Medium),
    Font(R.font.instrument_semibold, FontWeight.SemiBold)
)
val Mono = FontFamily(Font(R.font.jetbrains_medium, FontWeight.Medium))

/** The type scale. Nothing is smaller than 12. */
object Type {
    private fun style(family: FontFamily, weight: FontWeight, size: Int, line: Int) =
        TextStyle(fontFamily = family, fontWeight = weight, fontSize = size.sp, lineHeight = line.sp)
    val title = style(Display, FontWeight.Bold, 28, 34)
    val headline = style(Display, FontWeight.Bold, 22, 28)
    val heading = style(Display, FontWeight.Bold, 17, 22)
    val body = style(Sans, FontWeight.Normal, 16, 22)
    val strong = style(Sans, FontWeight.SemiBold, 16, 22)
    val small = style(Sans, FontWeight.Normal, 14, 20)
    val label = style(Sans, FontWeight.Medium, 14, 20)
    val tiny = style(Sans, FontWeight.Normal, 12, 16)
    val mono = style(Mono, FontWeight.Medium, 14, 20)
}

val LocalPalette = staticCompositionLocalOf<Palette> { error("No theme") }

/** The colors of the theme in use. */
val colors: Palette @Composable get() = LocalPalette.current

@Composable
fun TerminalTheme(content: @Composable () -> Unit) {
    val dark = isDark()
    val p = palette()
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
