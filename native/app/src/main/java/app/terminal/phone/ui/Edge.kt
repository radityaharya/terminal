package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

private val EDGE = RoundedCornerShape(16.dp)

/** For what is open and for where one types. A screen has two of these at most: the rest is rows. */
@Composable
fun Modifier.edged() = clip(EDGE).background(colors.card).border(1.dp, colors.border, EDGE)

/** Lets something out of the margins of what it is in, by `over` on both sides. */
fun Modifier.bleed(over: Dp) = layout { measurable, constraints ->
    val extra = over.roundToPx() * 2
    val wide = if (constraints.hasBoundedWidth) constraints.maxWidth + extra else constraints.maxWidth
    val placeable = measurable.measure(constraints.copy(minWidth = if (constraints.hasBoundedWidth) wide else 0, maxWidth = wide))
    layout((placeable.width - extra).coerceAtLeast(0), placeable.height) { placeable.place(-over.roundToPx(), 0) }
}
