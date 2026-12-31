package app.terminal.phone.docker

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.RowScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Tabs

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
    actions: @Composable RowScope.() -> Unit = {},
    list: @Composable () -> Unit
) {
    Screen("Docker", onBack = onBack, subtitle = server, actions = actions, scroll = false) {
        Tabs(TABS, tab, onTab)
        Box(Modifier.weight(1f)) { Refreshable(refreshing, onRefresh) { list() } }
        bottom()
    }
}
