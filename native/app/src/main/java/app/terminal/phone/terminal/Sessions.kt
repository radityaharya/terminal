package app.terminal.phone.terminal

import androidx.compose.runtime.mutableStateListOf
import app.terminal.phone.connection.Connections
import app.terminal.phone.servers.Saved
import app.terminal.phone.settings.Settings

/** The open terminals. They are kept for as long as the app's process, so going back loses nothing. */
class Sessions(
    private val settings: Settings,
    private val connections: Connections,
    private val onCopy: (String) -> Unit,
    /** Told whenever one connected, ended or was closed. */
    private val onChange: () -> Unit
) {
    val all = mutableStateListOf<Session>()

    /** How many are connected. */
    val connected get() = all.count { it.status == Status.Connected }

    fun find(key: String) = all.firstOrNull { it.key == key }

    fun of(serverId: String) = all.filter { it.server.id == serverId }

    /** A new terminal on `server`, running `command` or the login shell. */
    fun open(server: Saved, command: String? = null, title: String? = null): Session {
        val same = of(server.id).size
        val name = title ?: if (same == 0) server.title else "${server.title} ${same + 1}"
        return Session(server, name, command, settings, connections, onCopy, onChange).also(all::add)
    }

    fun close(key: String) {
        val session = find(key) ?: return
        session.close()
        all.remove(session)
        onChange()
    }
}
