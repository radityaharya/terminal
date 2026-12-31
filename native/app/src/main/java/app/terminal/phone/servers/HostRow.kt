package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

/** From this text size on, a name and an address no longer fit beside each other. */
private const val LARGE_TEXT = 1.3f

/**
 * A host in one line: its name, and where it is. Tapping it connects; its badge, or a long press
 * anywhere, opens all else that can be done with it.
 */
@Composable
fun HostRow(
    host: Host,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onTools: (() -> Unit)? = null,
    /** The one the keyboard's Go would take. */
    chosen: Boolean = false,
    /** What was searched for, which is marked in the name. The address then has its user and port. */
    query: String = ""
) {
    val shape = RoundedCornerShape(16.dp)
    val look = if (chosen) Modifier.padding(horizontal = 12.dp).clip(shape).background(colors.muted) else Modifier
    val margin = if (chosen) 12.dp else 24.dp
    val wide = LocalDensity.current.fontScale >= LARGE_TEXT
    Row(
        modifier.fillMaxWidth().then(look)
            .combinedClickable(onClickLabel = "Connect", onLongClick = onTools, onLongClickLabel = "Tools", onClick = onClick)
            .heightIn(min = 48.dp).padding(end = margin),
        verticalAlignment = Alignment.CenterVertically
    ) {
        val tools = if (onTools == null) {
            Modifier
        } else {
            Modifier.clickable(role = Role.Button, onClick = onTools).semantics { contentDescription = "Tools for ${host.title}" }
        }
        Box(tools.height(48.dp).padding(start = margin, end = 12.dp), contentAlignment = Alignment.Center) { HostBadge(host.mark) }
        val address = if (query.isEmpty()) host.place else host.address
        if (wide) {
            Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
                Name(host, query)
                Address(host, address)
            }
        } else {
            Name(host, query, Modifier.widthIn(max = 200.dp))
            Address(host, address, Modifier.weight(1f).padding(start = 12.dp), TextAlign.End)
        }
    }
}

@Composable
private fun Name(host: Host, query: String, modifier: Modifier = Modifier) {
    val found = if (query.isEmpty()) -1 else host.title.indexOf(query, ignoreCase = true)
    val ink = host.mark.fill()
    val title = buildAnnotatedString {
        append(host.title)
        if (found >= 0) addStyle(SpanStyle(ink, fontWeight = FontWeight.Bold), found, found + query.length)
    }
    Text(title, modifier, colors.foreground, style = Type.strong, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

@Composable
private fun Address(host: Host, address: String, modifier: Modifier = Modifier, align: TextAlign = TextAlign.Start) {
    Text(
        // A host without a name goes by its address already.
        if (host.address == host.title) "" else address,
        modifier,
        style = Type.small,
        color = colors.mutedForeground,
        textAlign = align,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
}
