package app.terminal.phone.docker

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.vector.ImageVector
import app.terminal.phone.ui.Confirm
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException

/**
 * Something that changes the server. `keys` are the rows that show `working` while it runs.
 * `perform` runs off the main thread, and `done` on it once the lists have been read again.
 */
internal class Change(
    val title: String,
    val detail: String,
    val action: String,
    val working: String,
    val keys: List<String>,
    val destructive: Boolean = true,
    val icon: ImageVector? = null,
    val done: () -> Unit = {},
    val perform: (Connection) -> Unit
) {
    /** What to tell when it didn’t finish, such as “Couldn’t stop web. …”. */
    fun failure(why: String) = "Couldn’t ${title.removeSuffix("?").replaceFirstChar(Char::lowercase)}. $why"
}

internal data class Changing(
    /** Waits for the person to confirm it. */
    val asking: Change? = null,
    val busy: Map<String, String> = emptyMap(),
    /** The change that didn't finish, and why. */
    val failed: Pair<Change, String>? = null
)

/** The changes one screen makes to a server. A list is never blanked while one runs. */
internal class ServerChanges(
    private val scope: CoroutineScope,
    private val connect: () -> Connection,
    private val reread: suspend () -> Unit
) {
    private val mutable = MutableStateFlow(Changing())
    val state = mutable.asStateFlow()

    fun ask(change: Change) = mutable.update { it.copy(asking = change) }

    fun dismiss() = mutable.update { it.copy(asking = null) }

    fun run(change: Change) {
        if (change.keys.any { it in mutable.value.busy }) return
        mutable.update { it.copy(busy = it.busy + change.keys.associateWith { change.working }, failed = null, asking = null) }
        scope.launch {
            val why = try {
                withContext(Dispatchers.IO) { change.perform(connect()) }
                null
            } catch (failed: CoreException) {
                failed.message ?: "Docker didn’t finish that."
            }
            // Read again before the spinner goes, so the row never flashes its old state.
            reread()
            mutable.update { it.copy(busy = it.busy - change.keys.toSet(), failed = why?.let { said -> change to said }) }
            if (why == null) change.done()
        }
    }
}

/** Asks before a change is made. */
@Composable
internal fun ConfirmChange(change: Change, changes: ServerChanges) {
    Confirm(change.title, change.detail, change.action, changes::dismiss, change.destructive, change.icon) { changes.run(change) }
}
