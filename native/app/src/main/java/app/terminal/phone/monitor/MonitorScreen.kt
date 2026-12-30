package app.terminal.phone.monitor

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connected
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Segmented
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** How often the server is looked at, while this screen is shown. */
private const val INTERVAL = 2_000L

private val TABS = listOf("overview" to "Overview", "processes" to "Processes", "services" to "Services")

/** The monitor of a server: how busy it is, what runs on it, and its systemd services. */
@Composable
fun MonitorScreen(server: Saved, nav: Nav) {
    var tab by rememberSaveable { mutableStateOf("overview") }
    Screen("Monitor", onBack = nav::back, scroll = false) {
        Connected(server) { connection ->
            val watch = remember(server.id) { Watch() }
            val visible = rememberVisible()
            // Looks only while the screen is in front. Leaving the screen or the app cancels the loop.
            LaunchedEffect(connection, visible) {
                if (!visible) return@LaunchedEffect
                while (true) {
                    try {
                        val sample = withContext(Dispatchers.IO) { connection.systemSample(watch.look) }
                        watch.accept(sample)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (failed: Exception) {
                        watch.fail(failed.message ?: "Couldn’t read this server.")
                    }
                    delay(INTERVAL)
                }
            }
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Segmented(TABS, tab) { tab = it }
                }
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    when (tab) {
                        "processes" -> ProcessesTab(connection, watch)
                        "services" -> ServicesTab(connection, server, nav)
                        else -> OverviewTab(watch)
                    }
                }
            }
        }
    }
}

/** True while the app is in front, so that nothing is asked of a server in the background. */
@Composable
private fun rememberVisible(): Boolean {
    val owner = LocalLifecycleOwner.current
    var resumed by remember { mutableStateOf(owner.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
    DisposableEffect(owner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) resumed = true
            if (event == Lifecycle.Event.ON_PAUSE) resumed = false
        }
        owner.lifecycle.addObserver(observer)
        onDispose { owner.lifecycle.removeObserver(observer) }
    }
    return resumed
}
