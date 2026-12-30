package app.terminal.phone.terminal

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import app.terminal.phone.servers.Saved
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Which of the open terminals is shown, and what is done to it. */
class TerminalViewModel(private val graph: AppGraph, first: String) : ViewModel() {
    private var key by mutableStateOf(first)

    /** Missing once the last terminal is closed. */
    val session: Session? get() = graph.sessions.find(key)
    val tabs: List<TerminalTab> get() = graph.sessions.all.map { TerminalTab(it.key, it.title, it.status) }
    val servers: List<Saved> get() = graph.servers.all

    fun show(key: String) {
        this.key = key
    }

    fun open(server: Saved) = show(graph.sessions.open(server).key)

    /** Closes the shown terminal and turns to its neighbour. */
    fun close() {
        val all = graph.sessions.all
        val index = all.indexOfFirst { it.key == key }
        val next = all.getOrNull(index + 1) ?: all.getOrNull(index - 1)
        graph.sessions.close(key)
        if (next != null) show(next.key)
    }

    fun signInKey(server: Saved) = graph.profiles.serverKey(server.id)

    /** Logs in with another key, or as the profile says when `path` is null. */
    fun signInWith(session: Session, path: String?) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { graph.profiles.chooseServerKey(session.server.id, path) }
            graph.connections.forget(session.server.id)
            session.reconnect()
        }
    }
}
