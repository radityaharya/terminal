package app.terminal.phone.servers

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.ui.Toasts

/** The home tab: every host, one tap from a terminal. */
@Composable
fun HostsScreen(nav: Nav, listState: LazyListState) {
    val context = LocalContext.current.applicationContext
    val model = graphViewModel { HostsViewModel(it, HostMemory(context)) }
    val state by model.state.collectAsStateWithLifecycle()
    val haptics = LocalHapticFeedback.current

    LifecycleResumeEffect(model) {
        model.refresh()
        onPauseOrDispose {}
    }
    LaunchedEffect(model) {
        model.connects.collect { to ->
            nav.openTerminal(to.id)
            if (to.new) {
                Toasts.show("Saved ${to.title} to your hosts", "Undo") {
                    nav.closeTerminals(to.id)
                    model.unsave(to.id)
                }
            }
        }
    }
    BackHandler(enabled = model.query.isNotEmpty()) { model.search("") }

    HostsContent(
        state,
        model.query,
        HostsActions(
            search = model::search,
            go = model::go,
            filter = model::filter,
            fold = model::fold,
            quickConnect = model::quickConnect,
            connect = nav::openTerminal,
            tools = {
                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                model.showTools(it)
            },
            add = nav::newHost,
            sync = nav::sync
        ),
        ToolActions(
            dismiss = { model.showTools(null) },
            tool = nav::feature,
            terminal = nav::terminal,
            newTerminal = { nav.newTerminal(it) },
            edit = nav::editServer,
            duplicate = { model.duplicate(it, nav::editServer) },
            copyCommand = model::copyCommand,
            forgetPassword = model::forgetPassword,
            delete = {
                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                model.delete(it)
            }
        ),
        listState
    )
}
