package app.terminal.phone.docker

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
    tab: String,
    onTab: (String) -> Unit,
    onBack: () -> Unit,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    list: @Composable () -> Unit
) {
    Screen("Docker", onBack = onBack, scroll = false) {
        // No margin on the right, so that the chips run off the screen instead of being cut short of it.
        Box(Modifier.fillMaxWidth().padding(start = 16.dp)) { Chips(TABS, tab, onTab) }
        Refreshable(refreshing, onRefresh) { list() }
    }
}
