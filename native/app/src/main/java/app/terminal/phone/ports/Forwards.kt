package app.terminal.phone.ports

import androidx.compose.runtime.mutableStateListOf
import uniffi.terminal_core.Forward

/**
 * The ports of servers that are open on this phone. They live here, not in the screen, so that
 * leaving the Ports screen keeps them open. Each one stays until it is stopped or its server is
 * disconnected.
 */
object Forwards {
    /** A port of `serverId` that is open at `127.0.0.1:local` on this phone. */
    class Open(val serverId: String, val remote: UShort, val local: UShort, val forward: Forward)

    val all = mutableStateListOf<Open>()

    fun stop(open: Open) {
        open.forward.stop()
        all.remove(open)
    }
}
