package app.terminal.phone.terminal

import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import app.terminal.phone.ports.OpenPort
import app.terminal.phone.servers.Host
import app.terminal.phone.servers.HostMemory
import app.terminal.phone.servers.asHost
import app.terminal.phone.servers.recentOf
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.stateIn

/** An open terminal as its card shows it. */
data class SessionCard(
    val key: String,
    val title: String,
    val address: String,
    val icon: String = "server",
    val color: String = "",
    val status: Status = Status.Connected,
    /** The newest lines it has printed. */
    val lines: List<String> = emptyList(),
    /** What the login last said, or why the terminal ended. */
    val note: String = ""
)

/** An open port with the host it belongs to. */
data class HostPort(val serverId: String, val host: String, val port: OpenPort)

data class SessionListState(
    val sessions: List<SessionCard> = emptyList(),
    val ports: List<HostPort> = emptyList(),
    /** Offered while nothing is open. */
    val recent: List<Host> = emptyList()
)

/** How many lines of a terminal its card shows. */
const val GLIMPSE = 4

private const val LOOK_MILLIS = 700L

/** The newest lines with anything on them, oldest first. */
fun glimpse(transcript: Transcript): List<String> =
    (transcript.find("", GLIMPSE * 3).asReversed() + transcript.last).filter { it.isNotBlank() }.takeLast(GLIMPSE)

class SessionListViewModel(private val graph: AppGraph, private val memory: HostMemory) : ViewModel() {
    // What a terminal prints isn't observable, so the cards are also made again on a beat.
    private val beat = flow {
        while (true) {
            emit(Unit)
            delay(LOOK_MILLIS)
        }
    }

    val state: StateFlow<SessionListState> =
        combine(snapshotFlow { graph.sessions.all.map { it.status } to graph.forwards.all.size }, beat) { _, _ -> build() }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(), build())

    private fun build() = SessionListState(
        graph.sessions.all.map { session ->
            SessionCard(
                session.key,
                session.title,
                session.server.address,
                session.server.icon,
                session.server.color,
                session.status,
                glimpse(session.transcript),
                when (session.status) {
                    Status.Connecting -> session.progress
                    Status.Over -> session.ending
                    Status.Connected -> ""
                }
            )
        },
        graph.forwards.all.map {
            HostPort(it.serverId, graph.servers.find(it.serverId)?.title.orEmpty(), OpenPort(it.remote.toInt(), it.local.toInt()))
        },
        if (graph.sessions.all.isEmpty()) recentOf(graph.servers.all, memory.lastUsed()).map { it.asHost() } else emptyList()
    )

    fun close(key: String) = graph.sessions.close(key)

    fun reconnect(key: String) {
        graph.sessions.find(key)?.reconnect()
    }

    fun stop(port: HostPort) {
        graph.forwards.all.firstOrNull { it.local.toInt() == port.port.local }?.let(graph.forwards::stop)
    }
}
