package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp

private val CORNER = 16.dp

/** One slice of a card that a lazy list draws row by row: rounded and lined only where the card ends. */
@Composable
fun Modifier.slice(first: Boolean, last: Boolean): Modifier {
    val fill = colors.card
    val line = colors.border
    // Most rows are in the middle: a box with a line on either side, with nothing to clip.
    if (!first && !last) {
        return drawWithContent {
            drawRect(fill)
            drawContent()
            val width = 1.dp.toPx()
            drawRect(line, size = Size(width, size.height))
            drawRect(line, Offset(size.width - width, 0f), Size(width, size.height))
        }
    }
    val top = if (first) CORNER else 0.dp
    val bottom = if (last) CORNER else 0.dp
    return clip(RoundedCornerShape(top, top, bottom, bottom)).background(fill).drawWithCache {
        val width = 1.dp.toPx()
        val beyond = CORNER.toPx() * 2
        val from = if (first) width / 2 else -beyond
        val to = if (last) size.height - width / 2 else size.height + beyond
        val edge = Stroke(width)
        val corner = CornerRadius(CORNER.toPx() - width / 2)
        onDrawWithContent {
            drawContent()
            drawRoundRect(line, Offset(width / 2, from), Size(size.width - width, to - from), corner, edge)
        }
    }
}

/** One row of a card that is built row by row, so that a lazy list of any length still looks like a [Group]. */
@Composable
fun CardRow(first: Boolean, last: Boolean, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().slice(first, last)) {
        if (!first) HorizontalDivider(color = colors.border)
        content()
    }
}

/** The margins of a list that fills a page, clear of the system's navigation bar. */
@Composable
fun listPadding() = PaddingValues(
    start = 16.dp,
    end = 16.dp,
    top = 8.dp,
    bottom = 24.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
)

/** Controls under the thumb on a page that fills itself, above the keyboard. */
@Composable
fun BottomBar(content: @Composable ColumnScope.() -> Unit) {
    HorizontalDivider(color = colors.border)
    Column(
        Modifier.fillMaxWidth().background(colors.panel)
            .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content
    )
}
