package app.terminal.phone.docker

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.ports.Forwards
import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer

private const val REFRESH = 5_000L

/** The pages of Docker, one on top of another. Back goes to the one below. */
internal sealed interface DockerPage {
    data object Home : DockerPage

    data class Container(val id: String) : DockerPage

    data class Service(val id: String, val name: String) : DockerPage

    data class ContainerLog(val id: String, val name: String) : DockerPage

    data class ServiceLog(val id: String, val name: String) : DockerPage
}

internal sealed interface Containers {
    data object Loading : Containers

    data class Failed(val problem: DockerProblem) : Containers

    /** `stale` says why the list could not be read again, while the last one is still shown. */
    data class Ready(val list: List<DockerContainer>, val stale: DockerProblem? = null) : Containers
}

/** The names of what one container is joined to. */
internal data class Joined(val id: String, val volumes: List<String>, val networks: List<String>)

internal data class DockerState(
    val pages: List<DockerPage> = listOf(DockerPage.Home),
    val tab: String = "containers",
    val containers: Containers = Containers.Loading,
    val filter: Health? = null,
    val collapsed: Set<String> = emptySet(),
    val joined: Joined? = null,
    /** A port of this phone to show in the browser, until the screen has done so. */
    val browse: Int? = null,
    val refreshing: Boolean = false
)

internal class DockerViewModel(
    private val serverId: String,
    private val connect: () -> Connection,
    private val forget: () -> Unit,
    private val forwards: Forwards
) : ViewModel() {
    private val mutable = MutableStateFlow(DockerState())
    val state = mutable.asStateFlow()
    val changes = ServerChanges(viewModelScope, connect) { read() }

    /** One read at a time, so an older answer never replaces a newer one. */
    private val reading = Mutex()

    /** Keeps the list fresh until cancelled. */
    suspend fun watch() {
        while (true) {
            read()
            delay(REFRESH)
        }
    }

    private suspend fun read() = reading.withLock {
        val found = try {
            Containers.Ready(withContext(Dispatchers.IO) { connect().dockerContainers() })
        } catch (failed: CoreException) {
            val problem = DockerProblem.from(failed.message ?: "Couldn’t read the containers.")
            when (val last = mutable.value.containers) {
                is Containers.Ready -> last.copy(stale = problem)
                else -> Containers.Failed(problem)
            }
        }
        mutable.update { it.copy(containers = found) }
    }

    fun refresh() {
        viewModelScope.launch {
            mutable.update { it.copy(refreshing = true) }
            read()
            mutable.update { it.copy(refreshing = false) }
        }
    }

    fun retry(problem: DockerProblem) {
        // A new group counts from the next login.
        if (problem.needsNewLogin) forget()
        mutable.update { if (it.containers is Containers.Failed) it.copy(containers = Containers.Loading) else it }
        refresh()
    }

    fun show(tab: String) = mutable.update { it.copy(tab = tab) }

    fun open(page: DockerPage) {
        mutable.update { it.copy(pages = it.pages + page) }
        if (page is DockerPage.Container) readJoined(page.id)
    }

    fun back() = mutable.update { it.copy(pages = it.pages.dropLast(1).ifEmpty { it.pages }) }

    /** Choosing the filter that is on takes it off. */
    fun filter(health: Health) = mutable.update { it.copy(filter = health.takeIf { _ -> it.filter != health }) }

    fun toggle(group: String) = mutable.update {
        it.copy(collapsed = if (group in it.collapsed) it.collapsed - group else it.collapsed + group)
    }

    /** What can be undone is done at once. The rest asks first. */
    fun act(container: DockerContainer, action: DockerAction) {
        val change = containerChange(container, action)
        when (action) {
            DockerAction.START -> changes.run(change)

            DockerAction.STOP -> changes.run(
                change.then {
                    Toasts.show("Stopped ${container.label}", "Undo") { changes.run(containerChange(container, DockerAction.START)) }
                }
            )

            DockerAction.RESTART -> changes.ask(change)

            DockerAction.REMOVE -> changes.ask(change.then { leave(DockerPage.Container(container.id)) })
        }
    }

    fun actOnProject(group: ContainerGroup, action: DockerAction) {
        val name = group.project ?: return
        val change = projectChange(name, group.members, action)
        if (action == DockerAction.START) changes.run(change) else changes.ask(change)
    }

    private fun leave(page: DockerPage) = mutable.update { it.copy(pages = it.pages - page) }

    /** Docker lists what uses each volume and network, not the other way round. */
    private fun readJoined(id: String) {
        viewModelScope.launch {
            val name = (mutable.value.containers as? Containers.Ready)?.list?.find { it.id == id }?.name ?: return@launch
            try {
                val joined = withContext(Dispatchers.IO) {
                    val connection = connect()
                    Joined(
                        id,
                        connection.dockerVolumes().filter { name in it.usedBy }.map { it.name },
                        connection.dockerNetworks().filter { name in it.usedBy }.map { it.name }
                    )
                }
                mutable.update { it.copy(joined = joined) }
            } catch (ignored: CoreException) {
                // The rest of the page stands without these, and the list says what is wrong.
            }
        }
    }

    /** Opens a server port on this phone, or reuses the one already open. */
    fun openPort(remote: Int) {
        val open = forwards.all.firstOrNull { it.serverId == serverId && it.remote.toInt() == remote }
        if (open != null) {
            mutable.update { it.copy(browse = open.local.toInt()) }
            return
        }
        viewModelScope.launch {
            try {
                val forward = withContext(Dispatchers.IO) { connect().forward(remote.toUShort(), 0u) }
                forwards.all.add(Forwards.Open(serverId, forward.remotePort(), forward.localPort(), forward))
                mutable.update { it.copy(browse = forward.localPort().toInt()) }
            } catch (failed: CoreException) {
                Toasts.show(failed.message ?: "Couldn’t open port $remote")
            }
        }
    }

    fun browsed() = mutable.update { it.copy(browse = null) }

    /** The command for a shell in a container. It is only words, so nothing is asked of the server. */
    fun shellCommand(id: String, then: (String) -> Unit) {
        viewModelScope.launch {
            try {
                then(withContext(Dispatchers.IO) { connect().dockerExecCommand(id) })
            } catch (failed: CoreException) {
                Toasts.show(failed.message ?: "Couldn’t open a shell")
            }
        }
    }
}
