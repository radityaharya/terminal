package app.terminal.phone.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.Lucide

/** The top of a page: Back, its name over a line about it, and actions. `large` for a page rather than a file. */
@Composable
fun TitleBar(
    title: String,
    onBack: (() -> Unit)?,
    subtitle: String? = null,
    large: Boolean = false,
    actions: @Composable RowScope.() -> Unit = {}
) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = if (subtitle == null) 56.dp else 60.dp)
            .padding(start = if (onBack == null) 16.dp else 4.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (onBack != null) IconAction(Lucide.ArrowLeft, "Back", onBack)
        Column(Modifier.weight(1f).padding(horizontal = if (onBack == null) 0.dp else 4.dp)) {
            Text(
                title,
                style = when {
                    onBack == null -> Type.title
                    large -> Type.headline
                    else -> Type.heading
                },
                color = colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.MiddleEllipsis
            )
            if (subtitle != null) {
                Text(subtitle, style = Type.tiny, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        actions()
    }
}
