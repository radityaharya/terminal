package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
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
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide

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

/** A flat bordered card. */
@Composable
fun Card(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(
            RoundedCornerShape(16.dp)
        ).background(colors.card).border(1.dp, colors.border, RoundedCornerShape(16.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (title != null) Text(title, style = Type.heading, color = colors.foreground)
        content()
    }
}

/** A titled card that holds [ListRow]s. */
@Composable
fun Group(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null) Text(title, Modifier.padding(start = 4.dp, top = 8.dp), style = Type.label, color = colors.mutedForeground)
        Column(
            Modifier.fillMaxWidth().clip(
                RoundedCornerShape(16.dp)
            ).background(colors.card).border(1.dp, colors.border, RoundedCornerShape(16.dp)),
            content = content
        )
    }
}

/** One row of a [Group]. `divider` draws the line above it: pass `false` for the first. */
@Composable
fun ListRow(
    title: String,
    subtitle: String? = null,
    icon: ImageVector? = null,
    divider: Boolean = true,
    subtitleColor: Color = colors.mutedForeground,
    onLongClick: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    /** Puts the icon in a tile, for a row that is a thing of its own such as a server or a key. */
    tile: Boolean = false,
    iconTint: Color = colors.foreground,
    trailing: (@Composable () -> Unit)? = null
) {
    if (divider) HorizontalDivider(color = colors.border)
    val press = if (onClick != null) Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick) else Modifier
    Row(
        Modifier.fillMaxWidth().then(press).heightIn(min = if (tile) 68.dp else 56.dp).padding(
            start = 16.dp,
            top = 10.dp,
            bottom = 10.dp,
            end = if (trailing ==
                null
            ) {
                16.dp
            } else {
                8.dp
            }
        ),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (icon != null &&
            tile
        ) {
            Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(colors.muted), contentAlignment = Alignment.Center) {
                Icon(icon, null, Modifier.size(20.dp), tint = iconTint)
            }
        } else if (icon != null) {
            Icon(icon, null, Modifier.size(20.dp), tint = iconTint)
        }
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrEmpty()) {
                Text(
                    subtitle,
                    style = Type.small,
                    color = subtitleColor,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
        if (trailing !=
            null
        ) {
            trailing()
        } else if (onClick != null) {
            Icon(Lucide.ChevronRight, null, Modifier.size(18.dp), tint = colors.mutedForeground)
        }
    }
}
