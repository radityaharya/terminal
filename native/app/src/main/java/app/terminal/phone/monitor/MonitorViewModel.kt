package app.terminal.phone.monitor

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.docker.Polling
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
import uniffi.terminal_core.MonitorLook
import uniffi.terminal_core.MonitorProcess
import uniffi.terminal_core.MonitorSample

/** How often the server is looked at, while this screen is shown. */
private const val INTERVAL = 2_000L

/** The last values of one number, oldest first. */
internal data class Trend(val points: List<Float> = emptyList()) {
    operator fun plus(value: Double) = Trend((points + value.toFloat()).takeLast(CAPACITY))

    val latest get() = points.lastOrNull() ?: 0f
    val highest get() = points.maxOrNull() ?: 0f

    companion object {
        /** Two minutes and a half, at one look every two seconds. */
        const val CAPACITY = 75
    }
}

internal sealed interface MonitorState {
    data object Loading : MonitorState

    data class Failed(val why: String) : MonitorState

    /** `stale` says why the server could not be read again, while the last values are still shown. */
    data class Ready(
        val sample: MonitorSample,
        val cpu: Trend = Trend(),
        val memory: Trend = Trend(),
        val network: Trend = Trend(),
        val disk: Trend = Trend(),
        val stale: String? = null
    ) : MonitorState

    fun accept(next: MonitorSample): Ready {
        val last = this as? Ready ?: Ready(next)
        return Ready(
            next,
            last.cpu + next.cpu,
            last.memory + fraction(next.memory.used, next.memory.total) * 100,
            last.network + (next.received + next.sent),
            last.disk + (next.diskRead + next.diskWritten)
        )
    }

    fun fail(why: String): MonitorState = if (this is Ready) copy(stale = why) else Failed(why)
}

internal class MonitorViewModel(connect: () -> Connection) : ViewModel() {
    private val polling = Polling(connect)
    private val mutable = MutableStateFlow<MonitorState>(MonitorState.Loading)
    val state = mutable.asStateFlow()

    /** Goes back into the next look, so that rates are worked out from it. */
    private var look: MonitorLook? = null
    private val reading = Mutex()

    /** Looks until cancelled. */
    suspend fun watch() {
        while (true) {
            read()
            delay(INTERVAL)
        }
    }

    private suspend fun read() = reading.withLock {
        try {
            val sample = withContext(Dispatchers.IO) { polling.connection().systemSample(look) }
            look = sample.look
            mutable.update { it.accept(sample) }
        } catch (failed: CoreException) {
            mutable.update { it.fail(failed.message ?: "Couldn’t read this server.") }
        }
    }

    fun retry() {
        polling.again()
        mutable.update { if (it is MonitorState.Failed) MonitorState.Loading else it }
        viewModelScope.launch { read() }
    }

    fun end(process: MonitorProcess, force: Boolean) {
        viewModelScope.launch {
            val said = try {
                withContext(Dispatchers.IO) { polling.asked().endProcess(process.pid, process.started, force) }
                "Ended ${process.title}"
            } catch (failed: CoreException) {
                failed.message ?: "Couldn’t end ${process.title}"
            }
            Toasts.show(said)
            read()
        }
    }
}
