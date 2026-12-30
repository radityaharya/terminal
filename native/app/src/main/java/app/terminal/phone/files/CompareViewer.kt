package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.unit.dp
import app.terminal.phone.docker.Tool
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.TitleBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.WrapText

/** Two text files, the lines that differ marked with − and + as well as colour. */
@Composable
internal fun CompareContent(compare: Viewer.Compare, onBack: () -> Unit) {
    var wrap by rememberSaveable { mutableStateOf(true) }
    val lines = compare.lines
    val added = lines?.count { it.first == '+' } ?: 0
    val removed = lines?.count { it.first == '-' } ?: 0
    Column(Modifier.fillMaxSize().navigationBarsPadding()) {
        val summary = if (lines == null) null else "${plural(added, "line")} added, $removed removed"
        TitleBar("Compare", onBack, summary)
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text("− ${shownName(compare.oldPath)}", style = Type.mono, color = colors.destructive)
            Text("+ ${shownName(compare.newPath)}", style = Type.mono, color = colors.success)
        }
        HorizontalDivider(color = colors.border)
        Box(Modifier.weight(1f)) {
            when {
                lines == null -> Column(Modifier.padding(16.dp)) { Notice("These files differ too much to line up on a phone.") }
                added == 0 && removed == 0 -> Empty("The two are the same")
                else -> Lines(lines, wrap)
            }
        }
        if (lines != null && added + removed > 0) {
            BottomBar {
                Row(Modifier.fillMaxWidth()) {
                    Tool(Lucide.WrapText, if (wrap) "Wrap: on" else "Wrap: off", on = wrap) { wrap = !wrap }
                }
            }
        }
    }
}

/** More of an indent than this leaves too little of a wrapped line to read. */
private const val DEEPEST_INDENT = 16

@Composable
private fun Lines(lines: List<Pair<Char, String>>, wrap: Boolean) {
    // Tabs are shown as spaces, so that the indent of what wraps can be counted.
    val shown = remember(lines) { lines.map { (mark, text) -> mark to text.take(2_000).replace("\t", "    ") } }
    val longest = remember(shown) { shown.maxOfOrNull { it.second.length } ?: 0 }
    val character = with(LocalDensity.current) { monoWidth(10).toSp() } / 10
    Sideways(wrap, monoWidth(longest) + 56.dp) { width ->
        LazyColumn(width.fillMaxHeight(), contentPadding = PaddingValues(vertical = 8.dp)) {
            items(shown) { (mark, text) ->
                val fill = when (mark) {
                    '-' -> colors.destructiveSoft
                    '+' -> colors.success.copy(alpha = 0.16f)
                    else -> Color.Transparent
                }
                val indent = text.indexOfFirst { it != ' ' }.coerceIn(0, DEEPEST_INDENT)
                val style = Type.mono.copy(textIndent = TextIndent(restLine = character * indent))
                Row(Modifier.fillMaxWidth().background(fill).padding(start = 12.dp, end = 12.dp)) {
                    val sign = if (mark == '-') "−" else mark.toString()
                    Text(sign, Modifier.width(20.dp), style = Type.mono, color = colors.mutedForeground)
                    Text(text, style = style, color = colors.foreground, softWrap = wrap)
                }
            }
        }
    }
}
