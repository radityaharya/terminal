package app.terminal.phone.docker

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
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

/** One of the words under a log or a file. One that is on or off is lined while it is on. */
@Composable
internal fun RowScope.Tool(label: String, on: Boolean? = null, onClick: () -> Unit) {
    val line = colors.foreground
    val press = if (on == null) {
        Modifier.clickable(role = Role.Button, onClick = onClick)
    } else {
        Modifier.toggleable(on, role = Role.Switch) { onClick() }
    }
    Box(Modifier.weight(1f).heightIn(min = 48.dp).then(press), contentAlignment = Alignment.Center) {
        Text(
            label,
            Modifier.drawBehind {
                if (on == true) drawRect(line, Offset(0f, size.height + 4.dp.toPx()), Size(size.width, 2.dp.toPx()))
            },
            style = Type.label,
            color = if (on == false) colors.mutedForeground else colors.foreground,
            maxLines = 1
        )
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
