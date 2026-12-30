package app.terminal.phone.docker

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.ChevronUp
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.X

/** One of the buttons under a log or a file. `on` fills it, and its label says so too. */
@Composable
internal fun RowScope.Tool(icon: ImageVector, label: String, on: Boolean = false, onClick: () -> Unit) {
    Column(
        Modifier.weight(1f).heightIn(min = 56.dp).clip(RoundedCornerShape(12.dp))
            .background(if (on) colors.muted else colors.panel)
            .clickable(role = Role.Button, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = colors.foreground)
        Text(label, style = Type.tiny, color = colors.foreground, maxLines = 1)
    }
}

/** Where the chosen match is among them all, in words. */
internal fun findStatus(query: String, position: Int, count: Int, place: String) = when {
    query.isEmpty() -> "Type to find in this $place"
    count == 0 -> "No matches"
    else -> "${position + 1} of $count"
}

/** The find field of a log or a file, with the matches before and after. `enter` is the way the keyboard’s key goes. */
@Composable
internal fun ColumnScope.FindBar(
    query: String,
    status: String,
    hint: String,
    onQuery: (String) -> Unit,
    onStep: (Int) -> Unit,
    onClose: () -> Unit,
    enter: Int = 1,
    extra: @Composable () -> Unit = {}
) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(focus) { focus.requestFocus() }
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            status,
            Modifier.weight(1f).padding(start = 4.dp).semantics { liveRegion = LiveRegionMode.Polite },
            style = Type.label,
            color = colors.mutedForeground
        )
        extra()
        IconAction(Lucide.ChevronUp, "Previous match", { onStep(-1) })
        IconAction(Lucide.ChevronDown, "Next match", { onStep(1) })
        IconAction(Lucide.X, "Close find", onClose)
    }
    SearchBar(query, onQuery, hint, Modifier.focusRequester(focus), onGo = { onStep(enter) })
}
