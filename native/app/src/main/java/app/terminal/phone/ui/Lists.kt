package app.terminal.phone.ui

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** How good a state is. */
enum class Tone { Neutral, Good, Warning, Bad }

@Composable
fun Tone.ink() = when (this) {
    Tone.Neutral -> colors.mutedForeground
    Tone.Good -> colors.success
    Tone.Warning -> colors.warning
    Tone.Bad -> colors.destructive
}

/** Pulling down looks again. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Refreshable(refreshing: Boolean, onRefresh: () -> Unit, content: @Composable BoxScope.() -> Unit) {
    PullToRefreshBox(refreshing, onRefresh, Modifier.fillMaxSize(), content = content)
}

/** A card with an edge, for one thing that stands on its own. */
@Composable
fun Card(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().edged().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (title != null) Text(title, style = Type.heading, color = colors.foreground)
        content()
    }
}

/** [ListRow]s under a title. They run to the edges of the page or sheet, past its margins. */
@Composable
fun Group(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column {
        if (title != null) Text(title, Modifier.padding(top = 12.dp, bottom = 4.dp), style = Type.label, color = colors.mutedForeground)
        Column(
            Modifier.bleed(16.dp).fillMaxWidth(),
            content = content
        )
    }
}

/** One row of a list: a name, and one thing about it at the end or, when that takes a sentence, below. */
@Composable
fun ListRow(
    title: String,
    subtitle: String? = null,
    icon: ImageVector? = null,
    /** Of what is said about it, wherever that is. */
    subtitleColor: Color = colors.mutedForeground,
    onLongClick: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    iconTint: Color = colors.foreground,
    value: String? = null,
    modifier: Modifier = Modifier,
    /** Its state, before the name. */
    dot: Dot? = null,
    /** How long ago, in a column of its own after the value. */
    since: String? = null,
    onClickLabel: String? = null,
    onLongClickLabel: String? = null,
    trailing: (@Composable () -> Unit)? = null
) {
    val press = if (onClick != null) {
        Modifier.combinedClickable(
            onClickLabel = onClickLabel,
            onLongClickLabel = onLongClickLabel,
            onLongClick = onLongClick,
            onClick = onClick
        )
    } else {
        Modifier.semantics(mergeDescendants = true) {}
    }
    // Large text leaves no room beside the name.
    val below = isLargeText()
    val about = if (below) listOfNotNull(value?.ifEmpty { null }, since, subtitle).joinToString(" · ") else subtitle
    Row(
        modifier.fillMaxWidth().then(press).heightIn(min = 48.dp)
            .padding(start = ROW_MARGIN, end = if (trailing == null) ROW_MARGIN else 0.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (dot != null) Cursor(dot)
        if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint = iconTint)
        Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
            Text(title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            if (!about.isNullOrEmpty()) {
                Text(about, style = Type.small, color = subtitleColor, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (!below) {
            if (value != null) End(value, Modifier.widthIn(max = 180.dp), subtitleColor)
            if (since != null) End(since, Modifier.widthIn(min = 32.dp))
        }
        trailing?.invoke()
    }
}

@Composable
private fun End(text: String, modifier: Modifier, color: Color = colors.mutedForeground) = Text(
    text,
    modifier,
    style = Type.small,
    color = color,
    textAlign = TextAlign.End,
    maxLines = 1,
    overflow = TextOverflow.MiddleEllipsis
)
