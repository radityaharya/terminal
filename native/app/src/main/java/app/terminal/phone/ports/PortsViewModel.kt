package app.terminal.phone.ports

import android.content.SharedPreferences
import androidx.compose.runtime.snapshotFlow
import androidx.core.content.edit
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.ConnectionInterface
import uniffi.terminal_core.CoreException

/** A port of the server that is open at `127.0.0.1:local` on this phone. */
data class OpenPort(val remote: Int, val local: Int) {
    val address get() = "127.0.0.1:$local"
}

data class PortsState(
    val server: String,
    val open: List<OpenPort> = emptyList(),
    /** Ports of this server that were opened before, newest first. */
    val recent: List<Int> = emptyList(),
    /** The port being opened. */
    val opening: Int? = null,
    val problem: PortProblem? = null
)

/** Why `port` isn’t open, or isn’t shown. */
data class PortProblem(val port: Int, val message: String)

/** The ports opened before on each server, kept on this phone. */
class RecentPorts(private val store: SharedPreferences) {
    fun of(serverId: String): List<Int> = store.getString(serverId, "").orEmpty().split(',').mapNotNull { it.toIntOrNull() }

    fun add(serverId: String, port: Int) = store.edit {
        putString(serverId, (listOf(port) + of(serverId)).distinct().take(5).joinToString(","))
    }
}

class PortsViewModel(
    server: String,
    private val serverId: String,
    private val connect: () -> ConnectionInterface,
    private val forwards: Forwards,
    private val recents: RecentPorts
) : ViewModel() {
    private val own = MutableStateFlow(PortsState(server, recent = recents.of(serverId)))
    private val open = snapshotFlow {
        forwards.all.filter { it.serverId == serverId }.map { OpenPort(it.remote.toInt(), it.local.toInt()) }
    }
    val state = combine(own, open) { state, ports -> state.copy(open = ports) }
        .stateIn(viewModelScope, SharingStarted.Eagerly, own.value)

    /** Opens the port here, or takes the one already open, and hands its port on this phone to `show`. */
    fun open(remote: Int, show: (Int) -> Unit, local: Int = 0) {
        val existing = forwards.all.firstOrNull { it.serverId == serverId && it.remote.toInt() == remote }
        if (existing != null) {
            show(existing.local.toInt())
            return
        }
        if (own.value.opening != null) return
        own.update { it.copy(opening = remote, problem = null) }
        viewModelScope.launch {
            try {
                val forward = withContext(Dispatchers.IO) { connect().forward(remote.toUShort(), local.toUShort()) }
                forwards.all.add(Forwards.Open(serverId, forward.remotePort(), forward.localPort(), forward))
                recents.add(serverId, remote)
                own.update { it.copy(recent = recents.of(serverId)) }
                show(forward.localPort().toInt())
            } catch (failed: CoreException) {
                own.update { it.copy(problem = PortProblem(remote, failed.message ?: "Couldn’t open port $remote.")) }
            } finally {
                own.update { it.copy(opening = null) }
            }
        }
    }

    /** Stops at once. Undo opens it again at the same address, so a browser tab keeps working. */
    fun stop(port: OpenPort) {
        forwards.all.firstOrNull { it.serverId == serverId && it.remote.toInt() == port.remote }?.let(forwards::stop)
        Toasts.show("Stopped port ${port.remote}", "Undo") { open(port.remote, {}, port.local) }
    }

    fun problem(port: Int, message: String) = own.update { it.copy(problem = PortProblem(port, message)) }
}
