package app.terminal.phone.docker

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.Screen
import uniffi.terminal_core.Terminal

/** Lines that arrive together are shown together, at most this often. */
private const val PACE = 100L

internal sealed interface LogPhase {
    data object Connecting : LogPhase

    data object Following : LogPhase

    data object Ended : LogPhase

    data class Failed(val why: String) : LogPhase
}

/** What is being looked for. `current` is the chosen match, as a line number from the first ever. */
internal data class Find(val query: String = "", val matches: List<Long> = emptyList(), val current: Long? = null) {
    val position get() = matches.binarySearch(current ?: -1).coerceAtLeast(0)

    /** The matches anew. The chosen one stays, or else the newest is taken. */
    fun over(lines: LogLines, query: String = this.query): Find {
        val found = lines.matches(query)
        val kept = current?.takeIf { query == this.query && found.binarySearch(it) >= 0 }
        return Find(query, found, kept ?: found.lastOrNull())
    }

    /** The match before or after this one, going round. */
    fun step(by: Int): Find = if (matches.isEmpty()) this else copy(current = matches[(position + by).mod(matches.size)])
}

internal data class LogsState(val lines: LogLines = LogLines.EMPTY, val phase: LogPhase = LogPhase.Connecting, val find: Find? = null)

/** What the stream sends: some bytes, or the end of it, which is null. */
private typealias Piece = ByteArray?

internal class LogsViewModel(private val connect: () -> Connection, private val start: (Connection, Screen) -> Terminal) : ViewModel() {
    private val mutable = MutableStateFlow(LogsState())
    val state = mutable.asStateFlow()

    /** Follows the log until cancelled, which closes the stream. */
    suspend fun follow() = withContext(Dispatchers.Default) {
        val pieces = Channel<Piece>(Channel.UNLIMITED)
        val sink = object : Screen {
            override fun output(data: ByteArray) {
                pieces.trySend(data)
            }

            override fun closed(code: Int?) {
                pieces.trySend(null)
            }
        }
        mutable.update { LogsState(find = it.find) }
        val terminal = try {
            withContext(Dispatchers.IO) { start(connect(), sink) }
        } catch (failed: CoreException) {
            mutable.update { it.copy(phase = LogPhase.Failed(failed.message ?: "Couldn’t follow the log.")) }
            return@withContext
        }
        try {
            mutable.update { it.copy(phase = LogPhase.Following) }
            read(pieces)
            awaitCancellation()
        } finally {
            terminal.stop()
        }
    }

    private suspend fun read(pieces: Channel<Piece>) {
        val buffer = LogBuffer()
        var ended = false
        while (!ended) {
            var piece = pieces.receive()
            while (true) {
                if (piece == null) {
                    buffer.end()
                    ended = true
                    break
                }
                buffer.write(piece)
                val next = pieces.tryReceive()
                if (!next.isSuccess) break
                piece = next.getOrNull()
            }
            val lines = buffer.snapshot()
            val phase = if (ended) LogPhase.Ended else LogPhase.Following
            mutable.update { it.copy(lines = lines, phase = phase, find = it.find?.over(lines)) }
            delay(PACE)
        }
    }

    /** `null` closes the search. */
    fun find(query: String?) {
        if (query == null) {
            mutable.update { it.copy(find = null) }
            return
        }
        mutable.update { it.copy(find = (it.find ?: Find()).copy(query = query)) }
        viewModelScope.launch(Dispatchers.Default) {
            val found = Find().over(mutable.value.lines, query)
            // A newer key may have been typed meanwhile.
            mutable.update { if (it.find?.query == query) it.copy(find = found) else it }
        }
    }

    fun step(by: Int) = mutable.update { it.copy(find = it.find?.step(by)) }
}
