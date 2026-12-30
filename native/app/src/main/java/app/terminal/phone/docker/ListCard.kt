package app.terminal.phone.docker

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
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.colors

private val CORNER = 16.dp

/**
 * One row of a bordered card that is built row by row, so that a lazy list of any length still
 * looks like a `Group`.
 */
@Composable
internal fun CardRow(first: Boolean, last: Boolean, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val fill = colors.card
    val line = colors.border
    val top = if (first) CORNER else 0.dp
    val bottom = if (last) CORNER else 0.dp
    Column(
        modifier.fillMaxWidth().clip(RoundedCornerShape(top, top, bottom, bottom)).drawBehind {
            val radius = CORNER.toPx()
            val width = 1.dp.toPx()
            // The parts of the rounded box that belong to the rows above and below fall outside.
            val from = if (first) 0f else -radius * 2
            val to = if (last) size.height else size.height + radius * 2
            clipRect {
                drawRoundRect(fill, Offset(0f, from), Size(size.width, to - from), CornerRadius(radius))
                drawRoundRect(
                    line,
                    Offset(width / 2, from + width / 2),
                    Size(size.width - width, to - from - width),
                    CornerRadius(radius - width / 2),
                    style = Stroke(width)
                )
            }
        }
    ) {
        if (!first) HorizontalDivider(color = line)
        content()
    }
}

/** The margins of a list that fills a page, clear of the system's navigation bar. */
@Composable
internal fun listPadding() = PaddingValues(
    start = 16.dp,
    end = 16.dp,
    top = 8.dp,
    bottom = 24.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
)

/** Controls under the thumb on a page that fills itself, above the keyboard. */
@Composable
internal fun BottomBar(content: @Composable ColumnScope.() -> Unit) {
    HorizontalDivider(color = colors.border)
    Column(
        Modifier.fillMaxWidth().background(colors.panel)
            .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars))
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content
    )
}
