package app.terminal.phone.docker

import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerTask

private const val REFRESH = 3_000L

internal data class ServiceState(
    /** Null until they have been read once. */
    val tasks: List<DockerTask>? = null,
    val failure: DockerProblem? = null
)

/** One service of the swarm, its tasks read again every few seconds. */
internal class ServiceViewModel(val id: String, private val connect: () -> Connection) : ViewModel() {
    private val mutable = MutableStateFlow(ServiceState())
    val state = mutable.asStateFlow()
    private val polling = Polling(connect)
    val changes = ServerChanges(viewModelScope, polling::asked) { read() }

    suspend fun watch() {
        while (true) {
            read()
            delay(REFRESH)
        }
    }

    private suspend fun read() {
        try {
            val tasks = withContext(Dispatchers.IO) { polling.connection().dockerServiceTasks(id) }
            mutable.update { ServiceState(tasks) }
        } catch (failed: CoreException) {
            mutable.update { it.copy(failure = DockerProblem.from(failed.message ?: "Couldn’t read the tasks.")) }
        }
    }

    fun retry() {
        polling.again()
        mutable.update { it.copy(failure = null) }
        viewModelScope.launch { read() }
    }

    private fun change(
        title: String,
        detail: String,
        action: String,
        working: String,
        destructive: Boolean,
        icon: ImageVector? = null,
        perform: (Connection) -> Unit
    ) = Change(title, detail, action, working, listOf(id), destructive, icon, perform = perform)

    fun scale(count: UInt) = changes.ask(
        change("Scale to $count?", "Docker starts or stops tasks until there are $count.", "Scale", "Scaling…", false) {
            it.dockerServiceScale(id, count)
        }
    )

    fun update(image: String) = changes.ask(
        change("Update the image?", "Its tasks are replaced with $image.", "Update image", "Updating…", false) {
            it.dockerServiceUpdate(id, image)
        }
    )

    fun replace() = changes.ask(
        change("Replace the tasks?", "Each task is made again with the same settings, a few at a time.", "Replace", "Replacing…", false) {
            it.dockerServiceUpdate(id, null)
        }
    )

    fun rollback() = changes.ask(
        change("Roll back?", "Its tasks go back to the settings from before the last change.", "Roll back", "Rolling back…", true) {
            it.dockerServiceRollback(id)
        }
    )

    fun remove(leave: () -> Unit) = changes.ask(
        change(
            "Remove this service?",
            "Its tasks stop and it is gone. Docker keeps its volumes.",
            "Remove",
            "Removing…",
            true,
            Lucide.Trash2
        ) {
            it.dockerRemove(DockerItem.SERVICE, id)
        }.then(leave)
    )
}
