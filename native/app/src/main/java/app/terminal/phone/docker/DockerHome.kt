package app.terminal.phone.docker

import androidx.compose.runtime.Composable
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
    list: @Composable () -> Unit
) {
    Screen("Docker", onBack = onBack, subtitle = server, scroll = false) {
        Chips(TABS, tab, onTab, margin = 16.dp)
        Refreshable(refreshing, onRefresh) { list() }
    }
}
