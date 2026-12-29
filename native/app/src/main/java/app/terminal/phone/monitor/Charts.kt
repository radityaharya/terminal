package app.terminal.phone.monitor

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.colors

/**
 * A history of values drawn as a line, the newest at the right edge. Scaled to `top` when given, or
 * to the largest value shown.
 */
@Composable
fun Graph(points: List<Double>, top: Double? = null) {
    val line = colors.primary
    val rule = colors.border
    Canvas(Modifier.fillMaxWidth().height(96.dp)) {
        val ceiling = top ?: (points.maxOrNull() ?: 0.0).coerceAtLeast(1.0)
        val base = size.height
        drawLine(rule, Offset(0f, base), Offset(size.width, base), strokeWidth = 1.dp.toPx())
        if (points.size < 2) return@Canvas
        val step = size.width / (History.CAPACITY - 1)
        val path = Path()
        points.forEachIndexed { index, value ->
            val x = size.width - (points.size - 1 - index) * step
            val y = base - (value / ceiling).coerceIn(0.0, 1.0).toFloat() * base
            if (index == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        drawPath(path, line, style = Stroke(width = 2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

/** A bar filled to `fraction`, from 0 to 1. */
@Composable
fun Bar(fraction: Double) {
    Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(5.dp)).background(colors.muted)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(fraction.coerceIn(0.0, 1.0).toFloat()).background(colors.primary))
    }
}
