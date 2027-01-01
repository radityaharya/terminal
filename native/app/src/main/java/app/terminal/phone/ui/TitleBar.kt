package app.terminal.phone.ui

import androidx.compose.foundation.layout.Arrangement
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
import app.terminal.phone.servers.HostBadge
import app.terminal.phone.servers.LocalHost
import com.composables.icons.lucide.ChevronLeft
import com.composables.icons.lucide.Lucide

/** The top of a page: Back, its name beside what it belongs to, and actions. */
@Composable
fun TitleBar(
    title: String,
    onBack: (() -> Unit)?,
    subtitle: String? = null,
    /** How it stands, which comes after the title also on a screen about a host. */
    note: String? = null,
    actions: @Composable RowScope.() -> Unit = {}
) {
    val host = LocalHost.current
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(start = if (onBack == null) 24.dp else 8.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (onBack != null) IconAction(Lucide.ChevronLeft, "Back", onBack)
        if (host != null && onBack != null) HostBadge(host, Modifier.padding(end = 12.dp), here = true)
        Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            // On a screen about a host, the host comes first: this is where changes would land.
            val names = if (host != null && subtitle != null) listOf(subtitle, title) else listOfNotNull(title, subtitle, note)
            names.forEachIndexed { index, name ->
                Text(
                    name,
                    Modifier.weight(1f, fill = false),
                    style = if (index > 0) {
                        Type.body
                    } else if (onBack == null) {
                        Type.title
                    } else {
                        Type.heading
                    },
                    color = if (index > 0) colors.mutedForeground else colors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.MiddleEllipsis
                )
            }
        }
        actions()
    }
}
