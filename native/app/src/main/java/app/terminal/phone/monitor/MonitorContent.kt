package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Skeleton

internal val TABS = listOf("overview" to "Overview", "processes" to "Processes", "services" to "Services")

/** The page of the monitor, with its three parts to choose between under the thumb. */
@Composable
internal fun MonitorContent(server: String, tab: String, onTab: (String) -> Unit, onBack: () -> Unit, content: @Composable () -> Unit) {
    Screen("Monitor", onBack = onBack, subtitle = server, scroll = false) {
        Box(Modifier.weight(1f).fillMaxWidth()) { content() }
        BottomBar { Segmented(TABS, tab, onTab) }
    }
}

/** A part that shows numbers from the server, or why there are none yet. */
@Composable
internal fun Sampled(state: MonitorState, onRetry: () -> Unit, content: @Composable (MonitorState.Ready) -> Unit) {
    when (state) {
        MonitorState.Loading -> Box(Modifier.padding(16.dp)) { Skeleton(6) }
        is MonitorState.Failed -> Box(Modifier.padding(16.dp)) { Notice(state.why, retry = onRetry) }
        is MonitorState.Ready -> content(state)
    }
}
