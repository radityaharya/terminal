package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.slice
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Lucide

/**
 * A host in the list. Tapping it connects; `onTools` adds the button for all else, which a long
 * press opens too.
 */
@Composable
fun HostRow(
    host: Host,
    first: Boolean,
    last: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onTools: (() -> Unit)? = null,
    showGroup: Boolean = false
) {
    Column(modifier.fillMaxWidth().slice(first, last)) {
        if (!first) HorizontalDivider(Modifier.padding(start = 64.dp), color = colors.border)
        Row(
            Modifier.fillMaxWidth()
                .combinedClickable(onClickLabel = "Connect", onLongClick = onTools, onLongClickLabel = "Tools", onClick = onClick)
                .heightIn(min = 68.dp)
                .padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            HostTile(host.icon, host.color)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(host.title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                HostDetail(host, showGroup)
            }
            if (onTools != null) IconAction(Lucide.EllipsisVertical, "Tools for ${host.title}", onTools, colors.mutedForeground)
        }
    }
}

/** The icon of a host, in the colour it has on the computer. */
@Composable
fun HostTile(icon: String, color: String) {
    Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(colors.muted), contentAlignment = Alignment.Center) {
        Icon(signOf(icon), null, Modifier.size(20.dp), tint = tintOf(color) ?: colors.foreground)
    }
}

/** The address, after what the connection is doing when it is doing something. */
@Composable
private fun HostDetail(host: Host, showGroup: Boolean) {
    val (word, ink) = when (host.link) {
        Link.Connected -> "Connected ·" to colors.success
        Link.Connecting -> "Connecting…" to colors.warning
        Link.None -> null to colors.mutedForeground
    }
    val rest = if (showGroup && host.group.isNotEmpty()) "${host.address} · ${host.group}" else host.address
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (word != null) Text(word, style = Type.small, color = ink, maxLines = 1)
        Text(
            rest,
            Modifier.weight(1f, fill = false),
            style = Type.small,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
