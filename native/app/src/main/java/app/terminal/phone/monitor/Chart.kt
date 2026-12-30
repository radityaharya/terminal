package app.terminal.phone.monitor

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.colors

/**
 * A history of values as a filled line, the newest at the right edge. Scaled to `top` when given,
 * or to the largest value shown. The paths are made when the values change, not for each frame.
 */
@Composable
internal fun Chart(trend: Trend, describe: String, color: Color, top: Float? = null) {
    val rule = colors.border
    Spacer(
        Modifier.fillMaxWidth().padding(top = 8.dp).height(48.dp).semantics { contentDescription = describe }.drawWithCache {
            val points = trend.points
            val ceiling = top ?: trend.highest.coerceAtLeast(1f)
            val dot = 3.dp.toPx()
            val step = (size.width - dot) / (Trend.CAPACITY - 1)
            val height = size.height - dot * 2
            fun x(index: Int) = size.width - dot - (points.size - 1 - index) * step
            fun y(value: Float) = dot + height - (value / ceiling).coerceIn(0f, 1f) * height
            val line = Path()
            points.forEachIndexed { index, value ->
                if (index == 0) line.moveTo(x(index), y(value)) else line.lineTo(x(index), y(value))
            }
            val area = Path()
            if (points.isNotEmpty()) {
                area.addPath(line)
                area.lineTo(x(points.lastIndex), size.height)
                area.lineTo(x(0), size.height)
                area.close()
            }
            val stroke = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)
            val wash = color.copy(alpha = 0.12f)
            onDrawBehind {
                drawLine(rule, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
                if (points.isNotEmpty()) {
                    drawPath(area, wash)
                    drawPath(line, color, style = stroke)
                    drawCircle(color, dot, Offset(x(points.lastIndex), y(points.last())))
                }
            }
        }
    )
}

/** A bar filled to `fraction`, from 0 to 1. */
@Composable
internal fun Bar(fraction: Double, color: Color = colors.primary) {
    Box(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)).background(colors.muted)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(fraction.coerceIn(0.0, 1.0).toFloat()).background(color))
    }
}
