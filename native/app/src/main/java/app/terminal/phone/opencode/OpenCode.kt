package app.terminal.phone.opencode

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.Screen
import uniffi.terminal_core.Terminal

/** The OpenCode conversations, one per server, kept while the app runs. Used on the main thread only. */
object OpenCodes {
    private val byServer = HashMap<String, OpenCode>()

    fun of(serverId: String): OpenCode = byServer.getOrPut(serverId) { OpenCode() }
}

/**
 * The conversation of one server and the program that carries it. Leaving the screen doesn't end the program:
 * it runs until it ends, or until the folder is changed.
 */
class OpenCode {
    /** The conversation on screen, or null until a folder is chosen. */
    var chat by mutableStateOf<AcpChat?>(null)
        private set

    /** The home folder of the machine, once it is known. */
    var home by mutableStateOf("")

    private var current: Terminal? = null

    /** Counts the programs started: the output of an earlier one is ignored. */
    private var attempt = 0
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    /** Starts OpenCode in `folder`, or goes on with the conversation that is already there in that folder. */
    fun start(connection: Connection, machine: String, folder: String) {
        val existing = chat
        if (existing != null && existing.folder == folder) {
            if (existing.phase == Phase.Ended) launch(connection, existing)
            return
        }
        val next = AcpChat(machine, folder, home, "native")
        chat = next
        launch(connection, next)
    }

    /** Starts the program again for the conversation on screen, after it ended. */
    fun restart(connection: Connection) {
        val existing = chat ?: return
        if (existing.phase == Phase.Ended) launch(connection, existing)
    }

    private fun launch(connection: Connection, conversation: AcpChat) {
        current?.stop()
        current = null
        conversation.reopen()
        val mine = ++attempt
        val line = command(conversation.folder, "acp") + " 2>/dev/null"
        scope.launch {
            val started = try {
                withContext(Dispatchers.IO) { connection.follow(line, screen(mine, conversation)) }
            } catch (failed: Exception) {
                if (mine == attempt) conversation.processEnded(null)
                return@launch
            }
            if (mine != attempt) {
                started.stop()
                return@launch
            }
            current = started
            conversation.start(
                send = { text -> started.send((text + "\n").toByteArray()) },
                close = { started.stop() },
            )
        }
    }

    /** What the program prints goes to the conversation a line at a time, and its end is told once. */
    private fun screen(mine: Int, conversation: AcpChat): Screen {
        val lines = LineSplitter()
        return object : Screen {
            override fun output(data: ByteArray) {
                scope.launch {
                    if (mine == attempt) lines.feed(data).forEach { conversation.onLine(it) }
                }
            }

            override fun closed(code: Int?) {
                scope.launch {
                    if (mine == attempt) conversation.processEnded(code)
                }
            }
        }
    }
}

/** The shell line that runs OpenCode with `arguments` in `folder`, using the PATH it is installed on. */
fun command(folder: String, arguments: String): String =
    "cd ${shellQuote(folder)} && PATH=\"\$HOME/.opencode/bin:\$PATH\" exec opencode $arguments"

/** Puts text in single quotes for the server's shell. */
fun shellQuote(text: String): String = "'" + text.replace("'", "'\\''") + "'"
