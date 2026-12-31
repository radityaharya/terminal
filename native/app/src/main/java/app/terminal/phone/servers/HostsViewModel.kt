package app.terminal.phone.servers

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.text.AnnotatedString
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import app.terminal.phone.ports.OpenPort
import app.terminal.phone.terminal.HostPort
import app.terminal.phone.terminal.OpenTerminal
import app.terminal.phone.terminal.Session
import app.terminal.phone.terminal.Status
import app.terminal.phone.terminal.asOpenTerminal
import app.terminal.phone.terminal.peekAt
import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.CoreException

data class HostsState(
    val terminals: List<OpenTerminal> = emptyList(),
    val ports: List<HostPort> = emptyList(),
    val quick: Quick? = null,
    val list: HostList = HostList.NoHosts,
    val tools: Tools? = null
)

/** A host to open a terminal on. `new` when the search field has just saved it. */
data class Connect(val id: String, val title: String, val new: Boolean)

/** How long a deleted host can still be brought back: a little longer than its toast is shown. */
private const val UNDO_MILLIS = 6_000L

class HostsViewModel(private val graph: AppGraph, private val memory: HostMemory) : ViewModel() {
    private val servers = graph.servers

    /** Compose state, not part of [state], so that the field keeps up with the keyboard. */
    var query by mutableStateOf("")
        private set
    private var collapsed by mutableStateOf(memory.collapsed())
    private var lastUsed by mutableStateOf(memory.lastUsed())
    private var toolsFor by mutableStateOf<String?>(null)

    // Connections don't say when they open or close, so the list looks again when told to.
    private var looks by mutableIntStateOf(0)

    val state: StateFlow<HostsState> =
        snapshotFlow(::build).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), build())

    private val connectChannel = Channel<Connect>(Channel.CONFLATED)
    val connects = connectChannel.receiveAsFlow()

    private fun build(): HostsState {
        looks
        val all = servers.all
        val sessions = graph.sessions.all.groupBy { it.server.id }
        fun link(server: Saved): Link {
            val open = sessions[server.id].orEmpty()
            return when {
                open.any { it.status == Status.Connected } || graph.connections.isOpen(server.id) -> Link.Connected
                open.any { it.status == Status.Connecting } -> Link.Connecting
                else -> Link.None
            }
        }
        val tools = toolsFor?.let(servers::find)?.let { server ->
            Tools(
                server.asHost(link(server)),
                graph.prompts.remembers(server.id),
                sessions[server.id].orEmpty().map { it.key to it.title }
            )
        }
        return HostsState(
            graph.sessions.all.map(Session::asOpenTerminal),
            graph.forwards.all.map {
                HostPort(it.serverId, servers.find(it.serverId)?.title.orEmpty(), OpenPort(it.remote.toInt(), it.local.toInt()))
            },
            quickFor(query, all),
            hostList(all, query, collapsed, lastUsed, sessions.keys, link = ::link),
            tools
        )
    }

    fun refresh() {
        lastUsed = memory.lastUsed()
        looks++
    }

    fun search(text: String) {
        query = text
    }

    /** What is on a terminal's screen, for as long as someone looks. */
    fun peek(key: String): Flow<List<AnnotatedString>> = graph.sessions.find(key)?.let { peekAt(it.emulator) } ?: emptyFlow()

    fun reconnect(key: String) {
        graph.sessions.find(key)?.reconnect()
    }

    fun close(key: String) = graph.sessions.close(key)

    fun stop(port: HostPort) {
        graph.forwards.all.firstOrNull { it.local.toInt() == port.port.local }?.let(graph.forwards::stop)
    }

    fun fold(section: Section) {
        val name = section.key.removePrefix("group:")
        collapsed = if (name in collapsed) collapsed - name else collapsed + name
        memory.setCollapsed(collapsed)
    }

    fun showTools(id: String?) {
        toolsFor = id
    }

    /** Connects to a typed address, saving it first if it is new: the core logs in to saved servers. */
    fun quickConnect(quick: Quick.Connect) {
        viewModelScope.launch {
            val server = quick.savedId?.let(servers::find) ?: quick.target.let {
                Saved(host = it.host, user = it.user, port = it.port?.takeIf { port -> port != 22 } ?: 0)
            }
            if (quick.savedId == null && !attempt { servers.put(server) }) return@launch
            query = ""
            connectChannel.send(Connect(server.id, server.title, quick.savedId == null))
        }
    }

    /** The keyboard's Go: the address that was typed, or else the first host that was found. */
    fun go() {
        val now = build()
        val quick = now.quick
        if (quick is Quick.Connect) return quickConnect(quick)
        if (query.isBlank()) return
        val first = (now.list as? HostList.Sections)?.sections?.firstOrNull()?.hosts?.firstOrNull() ?: return
        query = ""
        connectChannel.trySend(Connect(first.id, first.title, new = false))
    }

    /** Takes back a host that the search field saved. */
    fun unsave(id: String) {
        viewModelScope.launch {
            attempt {
                servers.remove(id)
                graph.prompts.forget(id)
                graph.connections.forget(id)
            }
        }
    }

    fun duplicate(id: String, onEdit: (String) -> Unit) {
        val server = servers.find(id) ?: return
        val name = "${server.title} copy"
        viewModelScope.launch {
            var copy = ""
            if (attempt { copy = servers.duplicate(id, name) }) Toasts.show("Added $name", "Edit") { onEdit(copy) }
        }
    }

    fun copyCommand(id: String) {
        val server = servers.find(id) ?: return
        graph.copy(sshCommand(server, server.jumps.mapNotNull(servers::find)))
        Toasts.show("Copied the ssh command")
    }

    fun forgetPassword(id: String) {
        graph.prompts.forget(id)
        graph.connections.forget(id)
        looks++
        Toasts.show("Password forgotten")
    }

    /**
     * Deletes at once, with Undo. What can't be undone, closing its terminals and forgetting its
     * password and key, waits until Undo is gone.
     */
    fun delete(id: String) {
        val server = servers.find(id) ?: return
        val through = servers.all.count { id in it.jumps }
        viewModelScope.launch {
            var removed: Servers.Removed? = null
            if (!attempt { removed = servers.remove(id) }) return@launch
            val taken = removed ?: return@launch
            val cleanUp = launch {
                delay(UNDO_MILLIS)
                graph.sessions.of(id).forEach { graph.sessions.close(it.key) }
                graph.connections.forget(id)
                graph.prompts.forget(id)
                withContext(Dispatchers.IO) { servers.discard(id) }
            }
            val warning = when (through) {
                0 -> ""
                1 -> ". 1 host connects through it"
                else -> ". $through hosts connect through it"
            }
            Toasts.show("Deleted ${server.title}$warning", "Undo") {
                cleanUp.cancel()
                viewModelScope.launch { attempt { servers.restore(taken) } }
            }
        }
    }

    /** Runs a change to what is saved off the main thread and says why when it fails. */
    private suspend fun attempt(change: () -> Unit): Boolean = try {
        withContext(Dispatchers.IO) { change() }
        true
    } catch (failed: CoreException) {
        Toasts.show(failed.message ?: "Couldn’t save that.")
        false
    }
}
