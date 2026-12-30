package app.terminal.phone.docker

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Chips
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.Screen

private val TABS = listOf(
    "containers" to "Containers",
    "images" to "Images",
    "volumes" to "Volumes",
    "networks" to "Networks",
    "swarm" to "Swarm"
)

/** The first page of Docker: what kind of thing, and the list of it. */
@Composable
internal fun DockerHome(
    server: String,
    tab: String,
    onTab: (String) -> Unit,
    onBack: () -> Unit,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    /** What stays under the thumb below the list. */
    bottom: @Composable () -> Unit = {},
    list: @Composable () -> Unit
) {
    Screen("Docker", onBack = onBack, subtitle = server, scroll = false) {
        Chips(TABS, tab, onTab, margin = 16.dp)
        Box(Modifier.weight(1f)) { Refreshable(refreshing, onRefresh) { list() } }
        bottom()
    }
}
