package app.terminal.phone.files

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.Lucide

/** A title bar with a second line: Back, the name over a line about it, and actions. */
@Composable
internal fun TitleBar(
    title: String,
    onBack: () -> Unit,
    detail: String? = null,
    large: Boolean = false,
    actions: @Composable RowScope.() -> Unit = {}
) {
    Row(Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconAction(Lucide.ArrowLeft, "Back", onBack)
        Column(Modifier.weight(1f).padding(start = 4.dp, end = 4.dp)) {
            Text(
                shownName(title),
                style = if (large) Type.headline else Type.heading,
                color = colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.MiddleEllipsis
            )
            if (detail != null) {
                Text(detail, style = Type.tiny, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        actions()
    }
}

/** A file that is being read. Back leaves it. */
@Composable
internal fun OpeningContent(name: String, onBack: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TitleBar(name, onBack)
        Loading("Opening ${shownName(name)}…")
    }
}
