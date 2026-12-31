package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.inkOn
import app.terminal.phone.ui.readable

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

/** The host's own colour, or else one of the terminal's that its family shares. */
@Composable
fun Mark.fill(): Color = parsed(color) ?: colors.accents[Math.floorMod(family.hashCode(), colors.accents.size)]

private fun parsed(color: String): Color? = try {
    color.ifEmpty { null }?.let { Color(android.graphics.Color.parseColor(it)) }
} catch (unknown: IllegalArgumentException) {
    null
}

private const val TINT = 0.18f
private const val LETTERS_OF_SIZE = 0.46f

/** The mark itself: its letters on a dark tint of their colour. `faded` for what has ended. The name is always beside it, so it says nothing itself. */
@Composable
fun HostBadge(mark: Mark, modifier: Modifier = Modifier, size: Dp = 30.dp, faded: Boolean = false) {
    val fill = if (faded) colors.mutedForeground else mark.fill()
    val palette = colors
    val tint = remember(fill, palette) { lerp(palette.background, fill, TINT) }
    val ink = remember(fill, palette) { readable(fill, tint, palette.foreground) }
    val letters = with(LocalDensity.current) { (size * LETTERS_OF_SIZE).toSp() }
    Box(
        modifier.size(size).clip(RoundedCornerShape(7.dp)).background(tint).clearAndSetSemantics {},
        contentAlignment = Alignment.Center
    ) { Text(mark.letters, style = Type.mono.copy(fontSize = letters, lineHeight = letters), color = ink, maxLines = 1, softWrap = false) }
}

/** The name of a host as highlighted text: this is where you are. */
@Composable
fun HostTag(mark: Mark, title: String, modifier: Modifier = Modifier) {
    val fill = mark.fill()
    Text(
        title,
        modifier.clip(RoundedCornerShape(5.dp)).background(fill).padding(horizontal = 9.dp, vertical = 4.dp),
        style = Type.name,
        color = inkOn(fill),
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
}

/** The title of what belongs to a host, on a line that runs on to the edge as between the panes of a terminal. */
@Composable
fun HostRule(mark: Mark, title: String, modifier: Modifier = Modifier, style: TextStyle = Type.strong, faded: Boolean = false) {
    val line = if (faded) colors.mutedForeground else mark.fill()
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        HostBadge(mark, faded = faded)
        Text(
            title,
            Modifier.widthIn(max = 220.dp),
            color = if (faded) colors.mutedForeground else colors.foreground,
            style = style,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Box(Modifier.weight(1f).height(1.dp).background(line.copy(alpha = 0.32f)))
    }
}
