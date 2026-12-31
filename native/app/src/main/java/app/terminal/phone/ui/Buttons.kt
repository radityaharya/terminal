package app.terminal.phone.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * Filters in a line that scrolls sideways, each a key and its label. It fades out at an edge with more
 * beyond it. `margin` insets the first and last chip while the line itself runs to the edges.
 */
@Composable
fun Chips(
    options: List<Pair<String, String>>,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    margin: Dp = 0.dp
) {
    val scroll = rememberScrollState()
    Row(
        modifier.fillMaxWidth().fadingEdges(scroll).horizontalScroll(scroll).padding(horizontal = margin),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        for ((key, label) in options) {
            val on = key == value
            Box(
                Modifier.broughtIntoView(on).heightIn(min = 48.dp).selectable(on, role = Role.Tab) {
                    onChange(key)
                }.padding(vertical = 5.dp).clip(RoundedCornerShape(50))
                    .background(if (on) colors.primary else colors.muted).padding(horizontal = 16.dp, vertical = 9.dp),
                contentAlignment = Alignment.Center
            ) { Text(label, style = Type.label, color = if (on) colors.primaryForeground else colors.foreground, maxLines = 1) }
        }
    }
}

/** Keeps the chosen chip clear of the faded edges, also after the page was drawn anew. */
@Composable
private fun Modifier.broughtIntoView(chosen: Boolean): Modifier {
    val requester = remember { BringIntoViewRequester() }
    var size by remember { mutableStateOf(IntSize.Zero) }
    val fade = with(LocalDensity.current) { FADE.toPx() }
    LaunchedEffect(chosen, size) {
        if (chosen && size != IntSize.Zero) requester.bringIntoView(Rect(-fade, 0f, size.width + fade, size.height.toFloat()))
    }
    return bringIntoViewRequester(requester).onSizeChanged { size = it }
}

/** A 48dp icon button. */
@Composable
fun IconAction(icon: ImageVector, label: String, onClick: () -> Unit, tint: Color = colors.foreground) {
    IconButton(onClick = onClick) { Icon(icon, label, Modifier.size(20.dp), tint = tint) }
}

enum class ButtonKind { Primary, Secondary, Outline, Destructive }

@Composable
fun ActionButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    kind: ButtonKind = ButtonKind.Primary,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    /** Instead of the usual fill, such as the colour of the host it is about. */
    tint: Color? = null
) {
    val (fill, text) = if (tint != null) {
        tint to inkOn(tint)
    } else {
        when (kind) {
            ButtonKind.Primary -> colors.primary to colors.primaryForeground
            ButtonKind.Secondary -> colors.muted to colors.foreground
            ButtonKind.Outline -> Color.Transparent to colors.foreground
            ButtonKind.Destructive -> colors.destructiveSoft to colors.destructive
        }
    }
    Button(
        onClick,
        modifier.heightIn(min = 48.dp),
        enabled = enabled,
        shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = fill, contentColor = text),
        border = if (kind == ButtonKind.Outline) BorderStroke(1.dp, colors.input) else null
    ) {
        if (icon != null) Icon(icon, null, Modifier.padding(end = 8.dp).size(18.dp))
        Text(label, style = Type.strong)
    }
}

/** A row of choices, one of them taken. */
@Composable
fun Segmented(options: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted).padding(3.dp)) {
        for ((key, label) in options) {
            Box(
                Modifier.weight(1f).heightIn(min = 42.dp).clip(RoundedCornerShape(9.dp)).background(
                    if (key ==
                        value
                    ) {
                        colors.card
                    } else {
                        Color.Transparent
                    }
                ).clickable { onChange(key) },
                contentAlignment = Alignment.Center
            ) { Text(label, style = Type.label, color = if (key == value) colors.foreground else colors.mutedForeground, maxLines = 1) }
        }
    }
}

class Tile(val label: String, val icon: ImageVector, val onClick: () -> Unit)

/** Things to go to in two columns, so all of them are in sight and in reach of the thumb. */
@Composable
fun Tiles(tiles: List<Tile>) {
    Column {
        for (row in tiles.chunked(2)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (tile in row) {
                    Row(
                        Modifier.weight(1f).heightIn(min = 50.dp).clip(RoundedCornerShape(12.dp))
                            .clickable(role = Role.Button, onClick = tile.onClick).padding(horizontal = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        Icon(tile.icon, null, Modifier.size(20.dp), tint = colors.mutedForeground)
                        Text(tile.label, style = Type.body, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                if (row.size == 1) Box(Modifier.weight(1f))
            }
        }
    }
}

/** Something done seldom, as a word at the foot of a sheet. */
@Composable
fun QuietAction(label: String, onClick: () -> Unit, color: Color = colors.mutedForeground) {
    Box(
        Modifier.heightIn(
            min = 48.dp
        ).clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center
    ) { Text(label, style = Type.label, color = color) }
}
