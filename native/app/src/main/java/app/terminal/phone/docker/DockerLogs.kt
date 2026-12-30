package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.connection.Connected
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.Screen as Stream
import uniffi.terminal_core.Terminal

/** How many lines of a log are kept on the screen. */
private const val KEPT = 2000

private val ANSI = Regex("\u001B\\[[0-9;?]*[ -/]*[@-~]")

/** What the stream sends: some bytes, or the end of it. */
private sealed interface Piece {
    class Bytes(val data: ByteArray) : Piece

    class Ended(val code: Int?) : Piece
}

/**
 * The last [KEPT] lines of a log. Written from the main thread only. A line is cut at each
 * newline, and colour codes are taken out.
 */
private class LogLines {
    val lines = mutableStateListOf<String>()
    private val partial = ByteArrayOutputStream()

    fun write(data: ByteArray) {
        for (byte in data) {
            if (byte == '\n'.code.toByte()) line() else partial.write(byte.toInt())
        }
    }

    /** Puts what is left, without a newline, in as a line of its own. */
    fun end() {
        if (partial.size() > 0) line()
    }

    private fun line() {
        val text = String(partial.toByteArray(), Charsets.UTF_8).trimEnd('\r').replace(ANSI, "")
        partial.reset()
        lines.add(text)
        val extra = lines.size - KEPT
        if (extra > 0) repeat(extra) { lines.removeAt(0) }
    }
}

/**
 * A full-screen live log. `start` opens the stream on the connection; it is closed when the page
 * is left.
 */
@Composable
fun LogPage(server: Saved, title: String, onBack: () -> Unit, start: (Connection, Stream) -> Terminal) {
    Screen(title, onBack = onBack, scroll = false) {
        Connected(server) { connection -> LogView(connection, start) }
    }
}

@Composable
private fun LogView(connection: Connection, start: (Connection, Stream) -> Terminal) {
    val log = remember { LogLines() }
    var ended by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val list = rememberLazyListState()

    LaunchedEffect(connection) {
        val pieces = Channel<Piece>(Channel.UNLIMITED)
        val sink = object : Stream {
            override fun output(data: ByteArray) {
                pieces.trySend(Piece.Bytes(data))
            }

            override fun closed(code: Int?) {
                pieces.trySend(Piece.Ended(code))
            }
        }
        val terminal = try {
            withContext(Dispatchers.IO) { start(connection, sink) }
        } catch (failed: Exception) {
            failure = failed.message ?: "Couldn’t follow the log."
            return@LaunchedEffect
        }
        try {
            var over = false
            while (!over) {
                when (val piece = pieces.receive()) {
                    is Piece.Bytes -> log.write(piece.data)

                    is Piece.Ended -> {
                        log.end()
                        over = true
                    }
                }
                // Keep up with the newest line unless the person has scrolled up.
                if (!list.canScrollForward) list.scrollToItem(maxOf(0, list.layoutInfo.totalItemsCount - 1))
            }
            ended = true
            awaitCancellation()
        } finally {
            // Leaving the page ends the stream.
            terminal.stop()
        }
    }

    LazyColumn(
        Modifier.fillMaxSize(),
        state = list,
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)
    ) {
        failure?.let { text -> item(key = "failure") { Notice(text) } }
        if (failure == null && log.lines.isEmpty() && !ended) item(key = "loading") { Loading("Waiting for lines…") }
        items(log.lines) { line ->
            Text(line, style = Type.mono, color = colors.foreground, modifier = Modifier.fillMaxWidth())
        }
        if (ended) item(key = "ended") { Text("The log has ended.", style = Type.small, color = colors.mutedForeground) }
    }
}
