package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.inkOn
import app.terminal.phone.ui.readable
import app.terminal.phone.ui.toned

/** What a host is known by at a glance: two letters in its colour. */
data class Mark(
    val letters: String,
    /** The colour it was given on the computer, as `#rrggbb`, or nothing. */
    val color: String,
    /** The name without its number: web-01 and web-02 look like the relatives they are. */
    val family: String
) {
    companion object {
        fun of(title: String, color: String = "") =
            Mark(lettersOf(title), color, title.lowercase().takeWhile { !it.isDigit() }.trimEnd('-', '_', '.', ' '))
    }
}

/** “w1” for web-01, “dp” for db-primary, “na” for nas and “40” for 192.0.2.40. */
fun lettersOf(title: String): String {
    val words = buildList {
        var word = StringBuilder()
        for (point in title.lowercase().codePoints().toArray()) {
            if (Character.isLetterOrDigit(point)) {
                word.appendCodePoint(point)
            } else if (word.isNotEmpty()) {
                add(word.toString())
                word = StringBuilder()
            }
        }
        if (word.isNotEmpty()) add(word.toString())
    }
    val first = words.firstOrNull() ?: return "··"
    val last = words.last()
    val number = last.all(Char::isDigit)
    return when {
        number && words.all { it.all(Char::isDigit) } -> last.takeLast(2)
        number -> first.letter(0) + last.last()
        words.size > 1 -> first.letter(0) + words[1].letter(0)
        else -> first.letter(0) + first.letter(1)
    }
}

private fun String.letter(index: Int): String =
    if (codePointCount(0, length) <= index) "" else String(Character.toChars(codePointAt(offsetByCodePoints(0, index))))

/** The host's own colour, or else one of the terminal's that its family shares, as loud as those of other hosts. */
@Composable
fun Mark.fill(): Color {
    val palette = colors
    return remember(this, palette) {
        parsed(color)?.let { toned(it, palette.background.luminance() < 0.4f) }
            ?: palette.accents[Math.floorMod(family.hashCode(), palette.accents.size)]
    }
}

private fun parsed(color: String): Color? = try {
    color.ifEmpty { null }?.let { Color(android.graphics.Color.parseColor(it)) }
} catch (unknown: IllegalArgumentException) {
    null
}

private const val TINT = 0.18f
private const val LETTERS_OF_SIZE = 0.49f

/**
 * The mark itself: its letters on a tint of their colour, or on all of it for where the person is, with `here`.
 * The name is always beside it, so it says nothing itself.
 */
@Composable
fun HostBadge(mark: Mark, modifier: Modifier = Modifier, size: Dp = 28.dp, here: Boolean = false, faded: Boolean = false) {
    val fill = if (faded) colors.mutedForeground else mark.fill()
    val palette = colors
    val back = if (here) fill else remember(fill, palette) { lerp(palette.background, fill, TINT) }
    val ink = if (here) inkOn(fill) else remember(fill, palette) { readable(fill, back, palette.foreground) }
    val letters = with(LocalDensity.current) { (size * LETTERS_OF_SIZE).toSp() }
    Box(
        modifier.size(size).clip(RoundedCornerShape(size * 0.28f)).background(back).clearAndSetSemantics {},
        contentAlignment = Alignment.Center
    ) {
        Text(
            mark.letters,
            style = Type.strong.copy(fontWeight = FontWeight.SemiBold, fontSize = letters, lineHeight = letters),
            color = ink,
            maxLines = 1,
            softWrap = false
        )
    }
}

/** The host that the screen is about, for its title. */
val LocalHost = staticCompositionLocalOf<Mark?> { null }
