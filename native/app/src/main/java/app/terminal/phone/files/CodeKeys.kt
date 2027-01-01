package app.terminal.phone.files

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.text.TextRange

internal enum class Move { Left, Right, Up, Down }

/** A key that a phone’s keyboard hides or lacks: it types `text`, or moves the cursor. */
internal data class CodeKey(val label: String, val name: String, val text: String = "", val move: Move? = null)

private fun symbol(text: String, name: String) = CodeKey(text, name, text)

internal val CODE_KEYS = listOf(
    CodeKey("Tab", "Tab", "\t"),
    CodeKey("←", "Left", move = Move.Left),
    CodeKey("↓", "Down", move = Move.Down),
    CodeKey("↑", "Up", move = Move.Up),
    CodeKey("→", "Right", move = Move.Right),
    symbol("-", "Minus"),
    symbol("_", "Underscore"),
    symbol("/", "Slash"),
    symbol("|", "Pipe"),
    symbol("$", "Dollar"),
    symbol("{", "Left brace"),
    symbol("}", "Right brace"),
    symbol("[", "Left bracket"),
    symbol("]", "Right bracket"),
    symbol("(", "Left parenthesis"),
    symbol(")", "Right parenthesis"),
    symbol("<", "Less than"),
    symbol(">", "Greater than"),
    symbol("=", "Equals"),
    symbol(";", "Semicolon"),
    symbol(":", "Colon"),
    symbol("\"", "Double quote"),
    symbol("'", "Single quote"),
    symbol("#", "Hash"),
    symbol("~", "Tilde"),
    symbol("&", "Ampersand")
)

/** Types the key where the cursor is, over what is selected, or moves the cursor. */
internal fun TextFieldState.press(key: CodeKey) = edit {
    val move = key.move
    if (move == null) {
        val start = selection.min
        replace(start, selection.max, key.text)
        selection = TextRange(start + key.text.length)
    } else {
        val from = when {
            selection.collapsed -> selection.end
            move == Move.Left || move == Move.Up -> selection.min
            else -> selection.max
        }
        // Left and right only drop a selection, as on a computer.
        val stays = !selection.collapsed && (move == Move.Left || move == Move.Right)
        selection = TextRange(if (stays) from else moved(asCharSequence(), from, move))
    }
}

/** Where the cursor goes from `at`. Up and down keep the column, in lines of the file rather than of the screen. */
internal fun moved(text: CharSequence, at: Int, move: Move): Int {
    fun lineStart(position: Int) = text.lastIndexOf('\n', position - 1).let { if (position == 0) 0 else it + 1 }
    fun lineEnd(position: Int) = text.indexOf('\n', position).let { if (it < 0) text.length else it }
    val column = at - lineStart(at)
    val to = when (move) {
        Move.Left -> at - 1

        Move.Right -> at + 1

        Move.Up -> {
            val start = lineStart(at)
            if (start == 0) 0 else minOf(lineStart(start - 1) + column, start - 1)
        }

        Move.Down -> {
            val end = lineEnd(at)
            if (end == text.length) end else minOf(end + 1 + column, lineEnd(end + 1))
        }
    }.coerceIn(0, text.length)
    // Never between the two halves of one character.
    val split = to in 1 until text.length && text[to].isLowSurrogate() && text[to - 1].isHighSurrogate()
    return when {
        !split -> to
        move == Move.Right -> to + 1
        else -> to - 1
    }
}
