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

internal sealed interface Resources {
    data object Loading : Resources

    data class Failed(val problem: DockerProblem) : Resources

    data class Ready(val list: List<Resource>, val stale: DockerProblem? = null) : Resources
}

/** The images, volumes or networks. Each kind is kept, so going back to it shows it at once. */
internal class ResourcesViewModel(private val connect: () -> Connection) : ViewModel() {
    private val mutable = MutableStateFlow(emptyMap<String, Resources>())
    val state = mutable.asStateFlow()
    private var shown = ""
    val changes = ServerChanges(viewModelScope, connect) { read(shown) }

    fun load(kind: String) {
        shown = kind
        viewModelScope.launch { read(kind) }
    }

    private suspend fun read(kind: String) {
        val found = try {
            Resources.Ready(withContext(Dispatchers.IO) { resources(kind, connect()) })
        } catch (failed: CoreException) {
            val problem = DockerProblem.from(failed.message ?: "Couldn’t read them.")
            when (val last = mutable.value[kind]) {
                is Resources.Ready -> last.copy(stale = problem)
                else -> Resources.Failed(problem)
            }
        }
        mutable.update { it + (kind to found) }
    }
}
