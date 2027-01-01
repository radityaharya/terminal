package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Tabs

internal val TABS = listOf("overview" to "Overview", "processes" to "Processes", "services" to "Services")

/** The page of the monitor, with its three parts to choose between. */
@Composable
internal fun MonitorContent(server: String, tab: String, onTab: (String) -> Unit, onBack: () -> Unit, content: @Composable () -> Unit) {
    Screen("Monitor", onBack = onBack, subtitle = server, scroll = false) {
        Tabs(TABS, tab, onTab)
        Box(Modifier.weight(1f).fillMaxWidth()) { content() }
    }
}

/** A part that shows numbers from the server, or why there are none yet. */
@Composable
internal fun Sampled(state: MonitorState, onRetry: () -> Unit, content: @Composable (MonitorState.Ready) -> Unit) {
    when (state) {
        MonitorState.Loading -> Skeleton(6, Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
        is MonitorState.Failed -> Box(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) { Notice(state.why, retry = onRetry) }
        is MonitorState.Ready -> content(state)
    }
}
