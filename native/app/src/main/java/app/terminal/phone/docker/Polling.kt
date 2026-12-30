package app.terminal.phone.docker

import uniffi.terminal_core.Connection
import uniffi.terminal_core.CoreException

/**
 * The connection for what is read every few seconds. After a login that failed or was cancelled it isn't
 * tried again until the person asks, so that the password sheet doesn't keep coming back and a server that
 * refuses isn't hammered. A command that fails on a live connection doesn't count.
 */
internal class Polling(private val connect: () -> Connection) {
    @Volatile
    private var gaveUp: CoreException? = null

    /** For the reads that repeat. Throws what the last login said, without trying again. Blocks. */
    fun connection(): Connection {
        gaveUp?.let { throw it }
        return try {
            connect()
        } catch (failed: CoreException) {
            gaveUp = failed
            throw failed
        }
    }

    /** The person asked, so the next use may log in. */
    fun again() {
        gaveUp = null
    }

    /** For what the person asked to be done. Blocks. */
    fun asked(): Connection {
        again()
        return connection()
    }
}
