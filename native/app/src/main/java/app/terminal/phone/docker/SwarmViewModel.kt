package app.terminal.phone.docker

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.DockerStored
import uniffi.terminal_core.DockerSwarm
import uniffi.terminal_core.DockerSwarmState

internal sealed interface Swarm {
    data object Loading : Swarm

    data class Failed(val problem: DockerProblem) : Swarm

    data class Ready(
        val swarm: DockerSwarm,
        /** Both null when they could not be read. */
        val secrets: List<DockerStored>? = null,
        val configs: List<DockerStored>? = null,
        val stale: DockerProblem? = null
    ) : Swarm
}

internal class SwarmViewModel(private val connect: () -> Connection) : ViewModel() {
    private val mutable = MutableStateFlow<Swarm>(Swarm.Loading)
    val state = mutable.asStateFlow()
    val changes = ServerChanges(viewModelScope, connect) { read() }

    fun load() {
        viewModelScope.launch { read() }
    }

    private suspend fun read() {
        val found = try {
            withContext(Dispatchers.IO) {
                val connection = connect()
                val swarm = connection.dockerSwarm()
                if (swarm.state == DockerSwarmState.MANAGER) {
                    Swarm.Ready(swarm, connection.dockerSecrets(), connection.dockerConfigs())
                } else {
                    Swarm.Ready(swarm)
                }
            }
        } catch (failed: CoreException) {
            val problem = DockerProblem.from(failed.message ?: "Couldn’t read the swarm.")
            when (val last = mutable.value) {
                is Swarm.Ready -> last.copy(stale = problem)
                else -> Swarm.Failed(problem)
            }
        }
        mutable.update { found }
    }
}
