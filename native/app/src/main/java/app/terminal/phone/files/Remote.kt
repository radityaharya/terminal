package app.terminal.phone.files

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.terminal_core.ConnectionInterface

/** The server, reached off the main thread. `connect` logs in again when the connection was lost. */
internal class Remote(private val connect: () -> ConnectionInterface) {
    suspend operator fun <T> invoke(call: ConnectionInterface.() -> T): T = withContext(Dispatchers.IO) { connect().call() }
}
