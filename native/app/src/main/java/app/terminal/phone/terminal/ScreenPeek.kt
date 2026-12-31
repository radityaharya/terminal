// termlib shows a terminal in one place at a time and keeps what is on it to itself. This file is the
// only one that reaches in; the library's version is pinned, so a change there shows when compiling.
@file:Suppress("INVISIBLE_REFERENCE", "INVISIBLE_MEMBER")

package app.terminal.phone.terminal

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.flow.sample
import kotlinx.coroutines.flow.take
import org.connectbot.terminal.TerminalEmulator
import org.connectbot.terminal.TerminalEmulatorImpl
import org.connectbot.terminal.TerminalLine
import org.connectbot.terminal.TerminalSnapshot

/** How many lines around the cursor are looked at, and how much of each. */
private const val PEEK_LINES = 8
private const val PEEK_COLUMNS = 64
private const val PEEK_MILLIS = 200L

/** The lines around the cursor, in their colours, whenever they change. */
@OptIn(FlowPreview::class)
fun peekAt(emulator: TerminalEmulator): Flow<List<AnnotatedString>> {
    val snapshots = (emulator as? TerminalEmulatorImpl)?.snapshot ?: return emptyFlow()
    // The first at once, and then no more often than an eye can follow.
    return merge(snapshots.take(1), snapshots.sample(PEEK_MILLIS)).map(::around).distinctUntilChanged().flowOn(Dispatchers.Default)
}

private fun around(screen: TerminalSnapshot): List<AnnotatedString> {
    // A program that draws the whole screen, such as htop, has what matters at the top.
    val last = if (screen.alternateScreen) PEEK_LINES - 1 else maxOf(screen.cursorRow, PEEK_LINES - 1)
    val first = (last - PEEK_LINES + 1).coerceAtLeast(0)
    // The ends of the lines are hardly ever written on, so what most of them have is the terminal's own ground.
    val ground = screen.lines.mapNotNull { it.cells.lastOrNull()?.bgColor }.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key
    return screen.lines.drop(first).take(PEEK_LINES).mapIndexed { index, line ->
        val cursor = screen.cursorCol.takeIf { screen.cursorVisible && first + index == screen.cursorRow }
        line.colored(cursor, screen.cursorColor, ground)
    }.filter { it.isNotBlank() }
}

private data class Ink(val text: Color, val fill: Color)

private fun TerminalLine.colored(cursor: Int?, cursorColor: Color, ground: Color?): AnnotatedString = buildAnnotatedString {
    val run = StringBuilder()
    var ink: Ink? = null
    fun flush() {
        val now = ink
        if (run.isNotEmpty() && now != null) withStyle(SpanStyle(color = now.text, background = now.fill)) { append(run.toString()) }
        run.clear()
    }
    val length = maxOf(cells.indexOfLast { it.char != ' ' && it.char != '\u0000' } + 1, cursor?.plus(1) ?: 0)
    cells.take(minOf(length, PEEK_COLUMNS)).forEachIndexed { column, cell ->
        val plain = if (cell.reverse) Ink(cell.bgColor, cell.fgColor) else Ink(cell.fgColor, cell.bgColor)
        val next = when {
            column == cursor -> Ink(plain.fill, cursorColor.takeIf { it.isSpecified && it.alpha > 0f } ?: plain.text)

            // Left out, so that the preview takes on what it is shown on.
            plain.fill == ground -> plain.copy(fill = Color.Transparent)

            else -> plain
        }
        if (next != ink) {
            flush()
            ink = next
        }
        run.append(if (cell.char == '\u0000') ' ' else cell.char)
        cell.combiningChars.forEach(run::append)
    }
    flush()
}
