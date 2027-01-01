package app.terminal.phone.files

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.text.TextRange
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EditingTest {
    private fun key(label: String) = CODE_KEYS.first { it.label == label }

    private fun TextFieldState.press(vararg labels: String) = labels.forEach { press(key(it)) }

    @Test
    fun aSymbolReplacesWhatIsSelectedAndCanBeUndone() {
        val field = TextFieldState("echo HOME", TextRange(5, 9))
        field.press("$", "{")
        assertEquals("echo \${", field.text.toString())
        assertEquals(TextRange(7), field.selection)
        assertTrue(field.undoState.canUndo)
    }

    @Test
    fun arrowsKeepTheColumnAndStayInside() {
        val field = TextFieldState("first\nab\nthird", TextRange(4))
        field.press("↓")
        assertEquals(TextRange(8), field.selection)
        field.press("↓")
        assertEquals(TextRange(11), field.selection)
        field.press("↓", "↓")
        assertEquals(TextRange(14), field.selection)
        field.press("↑", "↑", "↑", "←")
        assertEquals(TextRange(0), field.selection)
    }

    @Test
    fun anArrowNeverSplitsACharacter() {
        assertEquals(3, moved("a😀b", 1, Move.Right))
        assertEquals(1, moved("a😀b", 3, Move.Left))
    }

    @Test
    fun leftAndRightDropASelectionFirst() {
        val field = TextFieldState("abcdef", TextRange(1, 4))
        field.press("←")
        assertEquals(TextRange(1), field.selection)
    }

    @Test
    fun aStreamIsReadUpToItsLimit() {
        val bytes = ByteArray(100_000) { it.toByte() }
        assertArrayEquals(bytes, bytes.inputStream().readUpTo(100_000))
        assertNull(bytes.inputStream().readUpTo(99_999))
    }
}
