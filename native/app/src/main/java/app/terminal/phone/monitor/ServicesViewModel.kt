package app.terminal.phone.monitor

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.MonitorActed
import uniffi.terminal_core.MonitorService
import uniffi.terminal_core.MonitorServiceReport
import uniffi.terminal_core.MonitorServiceState
import uniffi.terminal_core.MonitorVerb

internal val MonitorService.key get() = "$user-$name"

/** Its name without the ending that every one of them has. */
internal val MonitorService.title get() = name.removeSuffix(".service")

internal sealed interface Services {
    data object Loading : Services

    data class Failed(val why: String) : Services

    /** The server doesn't run systemd. */
    data object None : Services

    data class Ready(val root: Boolean, val list: List<MonitorService>, val refreshing: Boolean = false, val stale: String? = null) :
        Services
}

/** The service that is open. */
internal data class ServiceDetail(
    val service: MonitorService,
    val report: MonitorServiceReport? = null,
    val failure: String? = null,
    /** Why the last change didn't happen. */
    val note: String? = null,
    /** A change that only a terminal can make, since sudo wants a password. */
    val needsSudo: MonitorVerb? = null
) {
    val state get() = report?.state ?: service.state
}

internal data class ServicesState(
    val services: Services = Services.Loading,
    val open: ServiceDetail? = null,
    val asking: MonitorVerb? = null,
    /** What is being done to which service, by its key. */
    val busy: Map<String, MonitorVerb> = emptyMap()
)

/** Failed ones first, then by name. */
internal fun ordered(services: List<MonitorService>) =
    services.sortedWith(compareBy<MonitorService> { it.state != MonitorServiceState.FAILED }.thenBy { it.name.lowercase() })

internal class ServicesViewModel(private val connect: () -> Connection) : ViewModel() {
    private val mutable = MutableStateFlow(ServicesState())
    val state = mutable.asStateFlow()

    fun load() {
        viewModelScope.launch {
            mutable.update { state ->
                val services = state.services
                state.copy(services = if (services is Services.Ready) services.copy(refreshing = true) else Services.Loading)
            }
            read()
        }
    }

    private suspend fun read() {
        val found = try {
            val answer = withContext(Dispatchers.IO) { connect().systemServices(true) }
            if (answer == null) Services.None else Services.Ready(answer.root, ordered(answer.services))
        } catch (failed: CoreException) {
            val why = failed.message ?: "Couldn’t read the services."
            when (val last = mutable.value.services) {
                is Services.Ready -> last.copy(refreshing = false, stale = why)
                else -> Services.Failed(why)
            }
        }
        mutable.update { it.copy(services = found) }
    }

    fun open(service: MonitorService) {
        mutable.update { it.copy(open = ServiceDetail(service)) }
        report()
    }

    fun close() = mutable.update { it.copy(open = null, asking = null) }

    /** Reads the open service again. */
    fun report() {
        val service = mutable.value.open?.service ?: return
        viewModelScope.launch {
            try {
                val report = withContext(Dispatchers.IO) { connect().serviceReport(service.name, service.user) }
                change(service) { it.copy(report = report, failure = null) }
            } catch (failed: CoreException) {
                change(service) { it.copy(failure = failed.message ?: "Couldn’t read this service.") }
            }
        }
    }

    private fun change(service: MonitorService, edit: (ServiceDetail) -> ServiceDetail) = mutable.update { state ->
        val open = state.open
        if (open?.service?.key == service.key) state.copy(open = edit(open)) else state
    }

    /** Starting can be undone, so it is done at once. */
    fun ask(verb: MonitorVerb) {
        if (verb == MonitorVerb.START) act(verb) else mutable.update { it.copy(asking = verb) }
    }

    fun dismiss() = mutable.update { it.copy(asking = null) }

    fun act(verb: MonitorVerb) {
        val service = mutable.value.open?.service ?: return
        if (service.key in mutable.value.busy) return
        mutable.update { it.copy(asking = null, busy = it.busy + (service.key to verb)) }
        change(service) { it.copy(note = null, needsSudo = null) }
        viewModelScope.launch {
            try {
                when (val acted = withContext(Dispatchers.IO) { connect().serviceAct(service.name, service.user, verb) }) {
                    is MonitorActed.Done -> Toasts.show("${verb.done} ${service.title}")

                    is MonitorActed.NeedsSudo -> change(service) {
                        it.copy(needsSudo = verb, note = "This needs sudo with a password, which can’t be given here.")
                    }

                    is MonitorActed.Failed -> change(service) {
                        it.copy(note = acted.said.ifBlank { "systemd couldn’t ${verb.command} ${service.title}." })
                    }
                }
            } catch (failed: CoreException) {
                change(service) { it.copy(note = failed.message ?: "It may or may not have been done. Check again.") }
            }
            read()
            report()
            mutable.update { it.copy(busy = it.busy - service.key) }
        }
    }
}

internal val MonitorVerb.command get() = name.lowercase()

internal val MonitorVerb.word get() = command.replaceFirstChar(Char::uppercase)

internal val MonitorVerb.working
    get() = when (this) {
        MonitorVerb.START -> "Starting…"
        MonitorVerb.RESTART -> "Restarting…"
        MonitorVerb.STOP -> "Stopping…"
    }

private val MonitorVerb.done
    get() = when (this) {
        MonitorVerb.START -> "Started"
        MonitorVerb.RESTART -> "Restarted"
        MonitorVerb.STOP -> "Stopped"
    }
