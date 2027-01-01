package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.colors

/** As many as can be told apart on a phone. */
private const val BARS = 40

/** The least a bar shows of itself, so that a quiet time still looks measured. */
private const val LEAST = 0.06f

/** The last values as bars, the newest at the end. Scaled to `top` when given, or to the largest value shown. */
@Composable
internal fun Chart(trend: Trend, color: Color, top: Float? = null) {
    val points = trend.points.takeLast(BARS)
    val ceiling = top ?: (points.maxOrNull() ?: 0f).coerceAtLeast(1f)
    Bars(points.map { it / ceiling }, BARS, Modifier.height(32.dp), color)
}

/** Bars of 0 to 1, in a line of `places` that fills from the end. */
@Composable
internal fun Bars(shares: List<Float>, places: Int, modifier: Modifier, color: Color = colors.input) {
    Spacer(
        modifier.fillMaxWidth().drawBehind {
            val gap = minOf(3.dp.toPx(), size.width / places / 3)
            val wide = (size.width - gap * (places - 1)) / places
            shares.forEachIndexed { index, share ->
                val high = share.coerceIn(LEAST, 1f) * size.height
                val left = size.width - (shares.size - index) * (wide + gap) + gap
                drawRect(color, Offset(left, size.height - high), Size(wide, high))
            }
        }
    )
}
