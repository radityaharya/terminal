package app.terminal.phone.monitor

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.Confirm
import uniffi.terminal_core.MonitorVerb

/** The monitor of a server: how busy it is, what runs on it, and its systemd services. */
@Composable
fun MonitorScreen(server: Saved, nav: Nav) {
    var tab by rememberSaveable { mutableStateOf("overview") }
    val monitor = graphViewModel("monitor-${server.id}") { MonitorViewModel { it.connections.get(server) } }
    val services = graphViewModel("services-${server.id}") { ServicesViewModel { it.connections.get(server) } }
    val sample by monitor.state.collectAsStateWithLifecycle()
    val listed by services.state.collectAsStateWithLifecycle()

    // Looks only while the screen is in front.
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { monitor.watch() } }

    val open = listed.open
    if (tab == "services" && open != null) {
        BackHandler(onBack = services::close)
        ServiceDetailContent(
            server.title,
            open,
            listed.busy[open.service.key],
            onBack = services::close,
            onAct = services::ask,
            onRefresh = services::report,
            onTerminal = { verb ->
                nav.newTerminal(server.id, "sudo systemctl ${verb.command} '${open.service.name}'", open.service.title)
            }
        )
        listed.asking?.let { verb ->
            Confirm(
                title = "${verb.word} ${open.service.title}?",
                detail = if (verb == MonitorVerb.STOP) {
                    "It stops, and what it serves stops with it until it is started again."
                } else {
                    "It stops and starts again, so it is down for a moment."
                },
                action = verb.word,
                onDismiss = services::dismiss,
                destructive = verb == MonitorVerb.STOP
            ) { services.act(verb) }
        }
        return
    }

    MonitorContent(server.title, tab, { tab = it }, nav::back) {
        when (tab) {
            "services" -> {
                LaunchedEffect(services) { services.load() }
                ServiceList(listed, services::open, services::load)
            }

            "processes" -> Sampled(sample, monitor::retry) { Processes(it, monitor::end, monitor::retry) }

            else -> Sampled(sample, monitor::retry) { Overview(it, monitor::retry) }
        }
    }
}
