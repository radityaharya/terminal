package app.terminal.phone.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp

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
        horizontalArrangement = Arrangement.spacedBy(24.dp)
    ) {
        val line = colors.foreground
        for ((key, label) in options) {
            val on = key == value
            Box(
                Modifier.broughtIntoView(on).heightIn(min = 48.dp).selectable(on, role = Role.Tab) { onChange(key) }.drawBehind {
                    if (on) drawRect(line, Offset(0f, size.height - 2.dp.toPx()), Size(size.width, 2.dp.toPx()))
                },
                contentAlignment = Alignment.Center
            ) { Text(label, style = Type.label, color = if (on) colors.foreground else colors.mutedForeground, maxLines = 1) }
        }
    }
}

/** The parts of a page, one of them shown, on a line under its title. */
@Composable
fun Tabs(options: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
    Column {
        Chips(options, value, onChange, margin = 24.dp)
        HorizontalDivider(color = colors.border)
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

/** A quiet word that does something, where a button would weigh too much. */
@Composable
fun TextAction(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier.heightIn(min = 48.dp).clickable(enabled, role = Role.Button, onClick = onClick).padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center
    ) { Text(label, style = Type.heading, color = if (enabled) colors.foreground else colors.mutedForeground, maxLines = 1) }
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
        modifier.heightIn(min = 52.dp),
        enabled = enabled,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
        shape = RoundedCornerShape(14.dp),
        colors = ButtonDefaults.buttonColors(containerColor = fill, contentColor = text),
        border = if (kind == ButtonKind.Outline) BorderStroke(1.dp, colors.border) else null
    ) {
        if (icon != null) Icon(icon, null, Modifier.padding(end = 8.dp).size(18.dp))
        Text(label, style = Type.heading, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Something to go to or to do, by name. */
class Word(val label: String, val main: Boolean = false, val danger: Boolean = false, val onClick: () -> Unit)

/** Names in columns, all in reach of the thumb. `quiet` for what is done seldom, under a line of its own. */
@Composable
fun Words(words: List<Word>, quiet: Boolean = false, columns: Int = 2) {
    val across = if (isLargeText()) minOf(columns, 2) else columns
    Column {
        if (quiet) HorizontalDivider(Modifier.padding(bottom = 8.dp), color = colors.border)
        for (row in words.chunked(across)) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                for (word in row) {
                    Box(
                        Modifier.weight(1f).heightIn(min = 48.dp).clickable(role = Role.Button, onClick = word.onClick),
                        contentAlignment = Alignment.CenterStart
                    ) {
                        Text(
                            word.label,
                            style = if (word.main) Type.heading else Type.strong,
                            color = when {
                                word.danger -> colors.destructive
                                quiet -> colors.mutedForeground
                                else -> colors.foreground
                            },
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                repeat(across - row.size) { Box(Modifier.weight(1f)) }
            }
        }
    }
}
