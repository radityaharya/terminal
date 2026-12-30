package app.terminal.phone.files

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

/** A line longer than this is shown in pieces, so that laying it out stays quick. */
private const val PIECE = 2_000

@Composable
internal fun rememberHighlighter(name: String): Highlighter {
    val look = colors
    return remember(name, look) { Highlighter(name, look) }
}

/** How wide `characters` of the monospace font are. */
@Composable
internal fun monoWidth(characters: Int): Dp {
    val measurer = rememberTextMeasurer()
    val style = Type.mono
    val one = remember(style) { measurer.measure("0".repeat(10), style).size.width / 10f }
    return with(LocalDensity.current) { (one * characters).toDp() }
}

private fun digits(lines: Int) = lines.coerceAtLeast(10).toString().length

/** The file in a field, with the number of each line beside it. */
@Composable
internal fun CodeEditor(text: TextFieldState, highlighter: Highlighter, wrap: Boolean) {
    // Where each line starts, to number only those and not the wrapped rest of them.
    val starts by remember(text) {
        derivedStateOf {
            val all = text.text
            buildList {
                add(0)
                for (at in all.indices) if (all[at] == '\n') add(at + 1)
            }.toIntArray()
        }
    }
    var layout by remember { mutableStateOf<(() -> TextLayoutResult?)?>(null) }
    val scroll = rememberScrollState()
    val sideways = rememberScrollState()
    val measurer = rememberTextMeasurer()
    val gutter = monoWidth(digits(starts.size)) + 20.dp
    val numbers = Type.mono.copy(color = colors.mutedForeground, textAlign = TextAlign.End)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val visible = maxHeight
        Box(
            Modifier.fillMaxSize().verticalScroll(scroll).drawBehind {
                val result = layout?.invoke() ?: return@drawBehind
                val top = 12.dp.toPx()
                val first = result.getLineForVerticalPosition(scroll.value - top)
                val last = result.getLineForVerticalPosition(scroll.value - top + scroll.viewportSize)
                for (line in first..last) {
                    val number = starts.binarySearch(result.getLineStart(line))
                    if (number < 0) continue
                    val label = measurer.measure((number + 1).toString(), numbers)
                    val x = gutter.toPx() - 8.dp.toPx() - label.size.width
                    drawText(label, topLeft = Offset(x, top + result.getLineBaseline(line) - label.firstBaseline))
                }
            }
        ) {
            val field = Modifier.fillMaxWidth().heightIn(min = visible).padding(start = gutter + 4.dp, end = 12.dp)
            BasicTextField(
                state = text,
                modifier = if (wrap) field else field.horizontalScroll(sideways),
                textStyle = Type.mono.copy(color = colors.foreground),
                cursorBrush = SolidColor(colors.foreground),
                outputTransformation = highlighter.typing,
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
                onTextLayout = { result -> layout = result },
                decorator = { inner -> Box(Modifier.padding(vertical = 12.dp)) { inner() } }
            )
        }
    }
}

/** A line of the file, or a piece of a very long one, which has no number. */
internal data class CodeLine(val number: Int?, val text: String)

internal fun codeLines(text: String): List<CodeLine> = text.lines().flatMapIndexed { index, line ->
    if (line.length <= PIECE) {
        listOf(CodeLine(index + 1, line))
    } else {
        line.chunked(PIECE).mapIndexed { piece, part -> CodeLine(if (piece == 0) index + 1 else null, part) }
    }
}

/** A file of any size, read line by line. */
@Composable
internal fun CodeView(text: String, highlighter: Highlighter, wrap: Boolean) {
    val lines = remember(text) { codeLines(text) }
    val gutter = monoWidth(digits(lines.lastOrNull { it.number != null }?.number ?: 1)) + 20.dp
    val longest = remember(lines) { lines.maxOfOrNull { it.text.length } ?: 0 }
    Sideways(wrap, gutter + monoWidth(longest) + 24.dp) { width ->
        SelectionContainer {
            LazyColumn(width.fillMaxHeight(), contentPadding = PaddingValues(vertical = 12.dp)) {
                itemsIndexed(lines) { _, line ->
                    Row(Modifier.fillMaxWidth()) {
                        Text(
                            line.number?.toString().orEmpty(),
                            Modifier.width(gutter).padding(end = 8.dp),
                            style = Type.mono,
                            color = colors.mutedForeground,
                            textAlign = TextAlign.End
                        )
                        Text(
                            remember(line, highlighter) { highlighter.line(line.text) },
                            Modifier.padding(start = 4.dp, end = 12.dp),
                            style = Type.mono,
                            color = colors.foreground,
                            softWrap = wrap
                        )
                    }
                }
            }
        }
    }
}

/** Gives `content` the screen’s width when lines wrap, and otherwise room for the longest one, scrolled sideways. */
@Composable
internal fun Sideways(wrap: Boolean, needed: Dp, content: @Composable (Modifier) -> Unit) {
    if (wrap) {
        content(Modifier.fillMaxWidth())
    } else {
        val scroll = rememberScrollState()
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val width = maxOf(needed, maxWidth)
            Box(Modifier.horizontalScroll(scroll)) { content(Modifier.widthIn(min = width).width(width)) }
        }
    }
}
