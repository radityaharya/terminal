package app.terminal.phone.zellij

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.ConnectionInterface
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.ZellijList
import uniffi.terminal_core.ZellijMode
import uniffi.terminal_core.ZellijOutcome
import uniffi.terminal_core.ZellijSession

/** What the server has of Zellij. */
sealed interface Zellij {
    data object Reading : Zellij

    data class Failed(val message: String) : Zellij

    data object Missing : Zellij

    data class TooOld(val version: String) : Zellij

    data class Ready(val list: ZellijList) : Zellij
}

sealed interface ZellijSheet {
    data class New(val name: String) : ZellijSheet

    data class More(val session: ZellijSession) : ZellijSheet

    data class End(val session: ZellijSession) : ZellijSheet

    data class Delete(val session: ZellijSession) : ZellijSheet
}

data class ZellijState(
    val server: String,
    val zellij: Zellij = Zellij.Reading,
    val refreshing: Boolean = false,
    /** A change that is going on, in words. */
    val busy: String? = null,
    /** Why the last thing didn’t work. */
    val problem: String? = null,
    /** Whether that was reading the list, which can be tried again. */
    val unread: Boolean = false,
    val sheet: ZellijSheet? = null
)

class ZellijViewModel(server: String, private val connect: () -> ConnectionInterface) : ViewModel() {
    private val mutable = MutableStateFlow(ZellijState(server))
    val state = mutable.asStateFlow()
    private var reading: Job? = null

    private suspend fun <T> onServer(call: ConnectionInterface.() -> T): T = withContext(Dispatchers.IO) { connect().call() }

    /** Reads the sessions again, and leaves what is shown until the new list is there. */
    fun refresh(pulled: Boolean = false) {
        reading?.cancel()
        mutable.update {
            val zellij = if (it.zellij is Zellij.Failed) Zellij.Reading else it.zellij
            it.copy(zellij = zellij, refreshing = pulled)
        }
        reading = viewModelScope.launch {
            try {
                val list = onServer { zellijList() }
                val found = when {
                    list == null -> Zellij.Missing
                    list.tooOld -> Zellij.TooOld(list.version)
                    else -> Zellij.Ready(list)
                }
                mutable.update {
                    val problem = if (it.unread) null else it.problem
                    it.copy(zellij = found, refreshing = false, problem = problem, unread = false)
                }
            } catch (failed: CoreException) {
                val why = failed.message ?: "Couldn’t read Zellij."
                mutable.update {
                    if (it.zellij is Zellij.Ready) {
                        it.copy(problem = why, unread = true, refreshing = false)
                    } else {
                        it.copy(zellij = Zellij.Failed(why), refreshing = false)
                    }
                }
            }
        }
    }

    fun show(sheet: ZellijSheet?) = mutable.update { it.copy(sheet = sheet) }

    /** Gets the command that opens a session, and hands it to `open` for a terminal. */
    fun start(name: String, mode: ZellijMode, open: (String, String) -> Unit) {
        val program = (mutable.value.zellij as? Zellij.Ready)?.list?.program ?: return
        mutable.update { it.copy(sheet = null, problem = null, unread = false) }
        viewModelScope.launch {
            try {
                open(onServer { zellijCommand(program, name, mode) }, name)
            } catch (failed: CoreException) {
                mutable.update { it.copy(problem = failed.message ?: "Couldn’t open “$name”.") }
            }
        }
    }

    fun end(session: ZellijSession) = change("Saving and ending ${session.name}…", session.name) { program ->
        zellijEnd(program, session.name)
    }

    fun delete(session: ZellijSession) = change("Deleting ${session.name}…", session.name, deleting = true) { program ->
        zellijDelete(program, session.name)
    }

    private fun change(progress: String, name: String, deleting: Boolean = false, call: ConnectionInterface.(String) -> ZellijOutcome) {
        val program = (mutable.value.zellij as? Zellij.Ready)?.list?.program ?: return
        mutable.update { it.copy(sheet = null, busy = progress, problem = null, unread = false) }
        viewModelScope.launch {
            try {
                val outcome = onServer { call(program) }
                val problem = problemOf(outcome, name)
                if (problem == null) Toasts.show(doneText(outcome, name, deleting))
                mutable.update { it.copy(problem = problem) }
            } catch (failed: CoreException) {
                mutable.update { it.copy(problem = failed.message ?: "Zellij couldn’t do that.") }
            }
            mutable.update { it.copy(busy = null) }
            refresh()
        }
    }
}

private fun doneText(outcome: ZellijOutcome, name: String, deleting: Boolean) = when {
    deleting -> "Deleted $name"
    outcome is ZellijOutcome.Done && outcome.kept -> "Ended $name. You can bring it back."
    else -> "Ended $name"
}

/** Why a change didn’t happen, or null when it did. */
internal fun problemOf(outcome: ZellijOutcome, name: String): String? = when (outcome) {
    is ZellijOutcome.Done -> null
    ZellijOutcome.Gone -> "“$name” has ended already."
    ZellijOutcome.Running -> "“$name” is running, so it wasn’t deleted. End it first."
    is ZellijOutcome.Unsaved -> "“$name” wasn’t ended, because it couldn’t be saved. ${outcome.reason}"
}
