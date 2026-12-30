package app.terminal.phone.docker

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

/** The room at the start of every line for the mark of a bad one. */
private val GUTTER = 16.dp

/** How the lines are shown. `find` marks what is looked for, and `fullTime` leaves timestamps whole. */
internal data class LogLook(val find: Find?, val wrap: Boolean, val fullTime: Boolean)

/** The lines of a log. A long press copies one as it was written. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun LogLinesView(lines: LogLines, look: LogLook, list: LazyListState, onCopy: (String) -> Unit) {
    val style = Type.mono.copy(fontSize = 12.sp, lineHeight = 18.sp, textDirection = TextDirection.Ltr, color = colors.foreground)
    val across = rememberScrollState()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        // Every character of the mono font is as wide as the next, so the widest line is known unmeasured.
        val measurer = rememberTextMeasurer()
        val one = remember(measurer, style.fontSize) { measurer.measure("0".repeat(10), style).size.width / 10f }
        val needed = with(LocalDensity.current) { (one * (lines.widest + 1)).toDp() } + GUTTER + 12.dp
        val width = if (look.wrap) maxWidth else maxOf(maxWidth, needed)
        Box(if (look.wrap) Modifier else Modifier.horizontalScroll(across)) {
            LazyColumn(Modifier.width(width).fillMaxHeight(), state = list, contentPadding = PaddingValues(vertical = 8.dp)) {
                items(count = lines.size, key = { lines.dropped + it }) { index ->
                    val text = lines[index]
                    val chosen = look.find?.current == lines.dropped + index
                    LogRow(
                        text,
                        look,
                        style,
                        Modifier.fillMaxWidth()
                            .background(if (chosen) colors.warningSoft else colors.background)
                            .combinedClickable(onClick = {}, onLongClickLabel = "Copy the line", onLongClick = { onCopy(text) })
                    )
                }
                item(key = "end") { Box(Modifier.size(1.dp)) }
            }
        }
    }
}

@Composable
private fun LogRow(line: String, look: LogLook, style: TextStyle, modifier: Modifier) {
    val stamp = remember(line) { stampOf(line) }
    val level = remember(line) { levelOf(line.substring(stamp?.length ?: 0)) }
    val ink = when (level) {
        Level.Error -> colors.destructive
        Level.Warning -> colors.warning
        null -> colors.foreground
    }
    val query = look.find?.query.orEmpty()
    // What is found inside a timestamp has to be seen, so that line keeps all of it.
    val short = stamp?.takeUnless { look.fullTime || found(line, query, before = it.length) }
    val shown = shownLine(line, stamp, short, query)
    Row(modifier.padding(end = 12.dp, top = 1.dp, bottom = 1.dp)) {
        Text(
            level?.mark.orEmpty(),
            Modifier.width(GUTTER).semantics { level?.let { contentDescription = it.word } },
            style = style.copy(color = ink, fontWeight = FontWeight.Bold),
            textAlign = TextAlign.Center,
            softWrap = false
        )
        Text(shown, style = style.copy(color = ink), softWrap = look.wrap)
    }
}

private fun found(line: String, query: String, before: Int): Boolean {
    val at = if (query.isEmpty()) -1 else line.indexOf(query, ignoreCase = true)
    return at in 0 until before
}

/** The line with its timestamp muted, cut to the time of day when `short` is given, and the matches marked. */
@Composable
private fun shownLine(line: String, stamp: Stamp?, short: Stamp?, query: String): AnnotatedString {
    val muted = SpanStyle(color = colors.mutedForeground)
    val mark = SpanStyle(background = colors.warning, color = colors.background)
    return buildAnnotatedString {
        if (short != null) {
            append(short.clock)
            append(' ')
            append(line, short.length, line.length)
            addStyle(muted, 0, short.clock.length)
        } else {
            append(line)
            if (stamp != null) addStyle(muted, 0, stamp.length)
        }
        if (query.isEmpty()) return@buildAnnotatedString
        val text = toAnnotatedString().text
        var at = text.indexOf(query, ignoreCase = true)
        while (at >= 0) {
            addStyle(mark, at, at + query.length)
            at = text.indexOf(query, at + query.length, ignoreCase = true)
        }
    }
}
