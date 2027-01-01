package app.terminal.phone.ports

import androidx.compose.runtime.mutableStateListOf
import uniffi.terminal_core.ConnectionInterface
import uniffi.terminal_core.Forward

/**
 * The ports of servers that are open on this phone. They live here, not in a screen, so that
 * leaving it keeps them open. Each one stays until it is stopped or its server is disconnected.
 */
class Forwards(
    /** Told how many are open whenever that changed. */
    private val onCount: (Int) -> Unit = {}
) {
    /** A port of `serverId` that is open at `127.0.0.1:local` on this phone. */
    class Open(val serverId: String, val remote: UShort, val local: UShort, val forward: Forward)

    val all = mutableStateListOf<Open>()

    /**
     * Opens a port, or takes the one that is open already. `local` 0 lets the phone choose. Blocks,
     * and throws [uniffi.terminal_core.CoreException] with a sentence for the person.
     */
    fun open(serverId: String, remote: Int, local: Int = 0, connect: () -> ConnectionInterface): Open {
        all.firstOrNull { it.serverId == serverId && it.remote.toInt() == remote }?.let { return it }
        val forward = connect().forward(remote.toUShort(), local.toUShort())
        return Open(serverId, forward.remotePort(), forward.localPort(), forward).also {
            all.add(it)
            onCount(all.size)
        }
    }

    fun stop(open: Open) {
        open.forward.stop()
        all.remove(open)
        onCount(all.size)
    }
}
