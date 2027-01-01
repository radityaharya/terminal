package app.terminal.phone.ui

import androidx.compose.foundation.ScrollState
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

/** How far in from an edge a line that scrolls sideways fades out when there is more beyond it. */
internal val FADE = 32.dp

/** Put before `horizontalScroll(scroll)`, so that the person sees that there is more to scroll to. */
fun Modifier.fadingEdges(scroll: ScrollState, over: Dp = FADE) = graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
    .drawWithContent {
        drawContent()
        val rtl = layoutDirection == LayoutDirection.Rtl
        val width = over.toPx()
        fun fade(from: Float, to: Float) = drawRect(
            Brush.horizontalGradient(listOf(Color.Transparent, Color.Black), startX = from, endX = to),
            topLeft = Offset(minOf(from, to), 0f),
            size = Size(width, size.height),
            blendMode = BlendMode.DstIn
        )
        if (if (rtl) scroll.canScrollForward else scroll.canScrollBackward) fade(0f, width)
        if (if (rtl) scroll.canScrollBackward else scroll.canScrollForward) fade(size.width, size.width - width)
    }

/** Lets lines that are longer than the room for them run out softly instead of being cut. */
fun Modifier.fadingEnd(over: Dp = FADE) = graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
    drawContent()
    val from = size.width - over.toPx()
    drawRect(
        Brush.horizontalGradient(listOf(Color.Black, Color.Transparent), startX = from, endX = size.width),
        topLeft = Offset(from, 0f),
        size = Size(over.toPx(), size.height),
        blendMode = BlendMode.DstIn
    )
}
