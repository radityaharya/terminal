package app.terminal.phone.docker

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Lucide
import uniffi.terminal_core.DockerContainer

/** One container. While something is done to it, `working` says what, in place of its state. */
@Composable
internal fun ContainerRow(container: DockerContainer, working: String?, onClick: () -> Unit, onMore: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).heightIn(min = 72.dp).padding(start = 16.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f).padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Facts(container, working)
        }
        IconAction(Lucide.EllipsisVertical, "Actions for ${container.label}", onMore, colors.mutedForeground)
    }
}

@Composable
private fun Facts(container: DockerContainer, working: String?) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            container.label,
            Modifier.weight(1f),
            style = Type.strong,
            color = colors.foreground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (working != null) Working(working) else container.badge.let { (word, tone) -> Badge(word, tone) }
    }
    Text(
        shortImage(container.image),
        style = Type.small,
        color = colors.mutedForeground,
        maxLines = 1,
        overflow = TextOverflow.MiddleEllipsis
    )
    val ports = portSummary(container.ports)
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            container.since,
            Modifier.weight(1f),
            style = Type.tiny,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (ports.isNotEmpty()) {
            Text(ports, style = Type.mono.copy(fontSize = 12.sp, lineHeight = 16.sp), color = colors.foreground, maxLines = 1)
        }
    }
}

/** A small spinner with what is going on. */
@Composable
internal fun Working(text: String) {
    Row(
        Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        CircularProgressIndicator(Modifier.size(14.dp), color = colors.foreground, strokeWidth = 2.dp)
        Text(text, style = Type.label, color = colors.foreground)
    }
}
