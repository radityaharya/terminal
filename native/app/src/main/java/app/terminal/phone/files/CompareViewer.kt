package app.terminal.phone.files

import androidx.compose.foundation.background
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
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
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
        TitleBar("Compare", onBack, summary) {
            IconAction(
                Lucide.WrapText,
                if (wrap) "Stop wrapping lines" else "Wrap lines",
                { wrap = !wrap },
                if (wrap) colors.foreground else colors.mutedForeground
            )
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text("− ${shownName(compare.oldPath)}", style = Type.mono, color = colors.destructive)
            Text("+ ${shownName(compare.newPath)}", style = Type.mono, color = colors.success)
        }
        HorizontalDivider(color = colors.border)
        when {
            lines == null -> Column(Modifier.padding(16.dp)) { Notice("These files differ too much to line up on a phone.") }
            added == 0 && removed == 0 -> Empty("The two are the same")
            else -> Lines(lines, wrap)
        }
    }
}

@Composable
private fun Lines(lines: List<Pair<Char, String>>, wrap: Boolean) {
    val longest = remember(lines) { lines.maxOfOrNull { it.second.length.coerceAtMost(2_000) } ?: 0 }
    Sideways(wrap, monoWidth(longest) + 56.dp) { width ->
        LazyColumn(width.fillMaxHeight(), contentPadding = PaddingValues(vertical = 8.dp)) {
            items(lines) { (mark, text) ->
                val fill = when (mark) {
                    '-' -> colors.destructiveSoft
                    '+' -> colors.success.copy(alpha = 0.16f)
                    else -> Color.Transparent
                }
                Row(Modifier.fillMaxWidth().background(fill).padding(start = 12.dp, end = 12.dp)) {
                    val sign = if (mark == '-') "−" else mark.toString()
                    Text(sign, Modifier.width(20.dp), style = Type.mono, color = colors.mutedForeground)
                    Text(text.take(2_000), style = Type.mono, color = colors.foreground, softWrap = wrap)
                }
            }
        }
    }
}
