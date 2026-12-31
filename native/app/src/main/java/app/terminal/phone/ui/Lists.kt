package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

enum class Tone { Neutral, Good, Warning, Bad, Brand }

/** A word about a state, such as “Running”. */
@Composable
fun Badge(text: String, tone: Tone = Tone.Neutral) {
    val (fill, ink) = when (tone) {
        Tone.Neutral -> colors.muted to colors.mutedForeground
        Tone.Good -> colors.success.copy(alpha = 0.14f) to colors.success
        Tone.Warning -> colors.warningSoft to colors.warning
        Tone.Bad -> colors.destructiveSoft to colors.destructive
        Tone.Brand -> colors.brand to colors.brandForeground
    }
    Text(
        text,
        Modifier.clip(RoundedCornerShape(6.dp)).background(fill).padding(horizontal = 7.dp, vertical = 2.dp),
        style = Type.tiny.copy(fontWeight = FontWeight.Medium),
        color = ink,
        maxLines = 1
    )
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

/** One row of a [Group]: a name, and one thing about it at the end or, when that takes a sentence, below. */
@Composable
fun ListRow(
    title: String,
    subtitle: String? = null,
    icon: ImageVector? = null,
    subtitleColor: Color = colors.mutedForeground,
    onLongClick: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    iconTint: Color = colors.foreground,
    value: String? = null,
    trailing: (@Composable () -> Unit)? = null
) {
    val press = if (onClick != null) Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick) else Modifier
    Row(
        Modifier.fillMaxWidth().then(press).heightIn(min = 48.dp)
            .padding(start = 16.dp, top = 8.dp, bottom = 8.dp, end = if (trailing == null) 16.dp else 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint = iconTint)
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrEmpty()) {
                Text(subtitle, style = Type.small, color = subtitleColor, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        if (value != null) {
            Text(
                value,
                Modifier.widthIn(max = 200.dp),
                style = Type.small,
                color = subtitleColor,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        trailing?.invoke()
    }
}
