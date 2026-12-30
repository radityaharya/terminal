package app.terminal.phone.terminal

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.Nav
import app.terminal.phone.browse
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.HostMemory
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Toasts
import app.terminal.phone.ui.terminalColors

/** Every open terminal and port: what tabs are on the desktop. */
@Composable
fun SessionList(nav: Nav, listState: LazyListState) {
    val context = LocalContext.current
    val model = graphViewModel { SessionListViewModel(it, HostMemory(context.applicationContext)) }
    val state by model.state.collectAsStateWithLifecycle()
    val haptics = LocalHapticFeedback.current
    var closing by remember { mutableStateOf<SessionCard?>(null) }
    val close = { key: String ->
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        model.close(key)
    }

    SessionListContent(
        state,
        terminalColors(),
        SessionActions(
            open = nav::terminal,
            // A terminal that has ended holds nothing that closing would stop.
            close = { if (it.status == Status.Over) close(it.key) else closing = it },
            reconnect = model::reconnect,
            browse = { if (!context.browse("http://${it.port.address}")) Toasts.show("No app on this phone opens web addresses.") },
            stop = model::stop,
            connect = nav::openTerminal,
            hosts = nav::hosts
        ),
        listState
    )
    closing?.let { card ->
        Confirm("Close ${card.title}?", "What is running in it stops.", "Close terminal", { closing = null }) { close(card.key) }
    }
}
