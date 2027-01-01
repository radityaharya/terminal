package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Dot
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.ink
import uniffi.terminal_core.DockerContainer

/** One container: what it is made from while it is well, and what is wrong when it isn't. `working` is what is being done to it. */
@Composable
internal fun ContainerRow(container: DockerContainer, working: String?, onClick: () -> Unit, onMore: () -> Unit) {
    val (word, tone) = container.badge
    val well = tone == Tone.Good
    ListRow(
        container.label,
        value = working ?: if (well) shortImage(container.image) else word,
        subtitleColor = if (well || working != null) colors.mutedForeground else tone.ink(),
        since = shortAge(container.since),
        dot = Dot(tone.ink(), word),
        onLongClickLabel = "Actions",
        onLongClick = onMore,
        onClick = onClick
    )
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
