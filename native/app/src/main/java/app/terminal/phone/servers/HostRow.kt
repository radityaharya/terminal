package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.inkOn
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide

/** From this text size on, a name and an address no longer fit beside each other. */
private const val LARGE_TEXT = 1.3f

/**
 * A host in one line, like a listing. Tapping it connects; its right end, or a long press anywhere,
 * opens all else that can be done with it.
 */
@Composable
fun HostRow(
    host: Host,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    onTools: (() -> Unit)? = null,
    /** The one the keyboard's Go would take, which is highlighted. */
    chosen: Boolean = false,
    /** From the edge to the name, less in a sheet that has a margin of its own. */
    inset: Dp = 20.dp
) {
    val fill = if (chosen) host.mark.fill() else Color.Transparent
    val name = if (chosen) inkOn(fill) else host.mark.ink()
    val quiet = if (chosen) name else colors.mutedForeground
    Row(
        modifier.fillMaxWidth().background(fill)
            .combinedClickable(onClickLabel = "Connect", onLongClick = onTools, onLongClickLabel = "Tools", onClick = onClick)
            .heightIn(min = 48.dp).padding(start = inset),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (LocalDensity.current.fontScale < LARGE_TEXT) {
            Name(host.title, name, Modifier.widthIn(max = 200.dp))
            Address(host, quiet, Modifier.weight(1f).padding(start = 12.dp), TextAlign.End)
        } else {
            Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
                Name(host.title, name)
                Address(host, quiet)
            }
        }
        if (onTools == null) Spacer(Modifier.width(inset)) else Since(host, quiet, onTools)
    }
}

@Composable
private fun Name(title: String, ink: Color, modifier: Modifier = Modifier) {
    Text(title, modifier, ink, style = Type.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

@Composable
private fun Address(host: Host, ink: Color, modifier: Modifier = Modifier, align: TextAlign = TextAlign.Start) {
    Text(
        // A host without a name goes by its address already.
        if (host.address == host.title) "" else host.address,
        modifier,
        style = Type.aside,
        color = ink,
        textAlign = align,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis
    )
}

/** A cursor while there is a way in, and otherwise how long ago there was one. It is the button for the tools. */
@Composable
private fun Since(host: Host, ink: Color, onTools: () -> Unit) {
    Box(
        Modifier.clickable(role = Role.Button, onClick = onTools).semantics { contentDescription = "Tools for ${host.title}" }
            .heightIn(min = 48.dp).widthIn(min = 62.dp).padding(end = 20.dp),
        contentAlignment = Alignment.CenterEnd
    ) {
        when (host.link) {
            Link.None -> if (host.used.isEmpty()) {
                Icon(Lucide.Ellipsis, null, Modifier.size(16.dp), tint = ink)
            } else {
                Text(host.used, style = Type.aside, color = ink, maxLines = 1)
            }

            Link.Connecting -> Cursor(colors.warning, "Connecting")

            Link.Connected -> Cursor(colors.success, "Connected")
        }
    }
}

@Composable
private fun Cursor(color: Color, meaning: String) {
    Box(Modifier.size(8.dp, 16.dp).background(color).semantics { contentDescription = meaning })
}
