package app.terminal.phone.servers

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.CoreException

/** What is typed and chosen on the edit screen. */
data class HostForm(
    val address: String = "",
    val user: String = "",
    val port: String = "",
    val name: String = "",
    val group: String = "",
    /** The path of the key to sign in with; null leaves it to the server's own. */
    val key: String? = null,
    /** The id of the host to go through, or empty. */
    val jump: String = ""
) {
    /** The port, 0 for the usual one, or null when what is typed is no port. */
    val portNumber: Int? get() = if (port.isBlank()) 0 else port.trim().toIntOrNull()?.takeIf { it in 1..65535 }

    /** With a user and port that are written in the address moved to their own fields. */
    fun split(): HostForm {
        val target = parseSshTarget(address) ?: return this
        if (target.user.isEmpty() && target.port == null && !target.explicit) return this
        return copy(
            address = target.host,
            user = target.user.ifEmpty { user },
            port = target.port?.toString() ?: port
        )
    }

    /** This form after `text` was typed into the address. Only a paste is split while typing. */
    fun withAddress(text: String): HostForm {
        val next = copy(address = text)
        return if (text.length - address.length > 1) next.split() else next
    }
}

/** What stops the form from being saved, or null. `mayLackUser` for a host that came without one. */
fun HostForm.missing(mayLackUser: Boolean): String? {
    val filled = split()
    return when {
        filled.address.isBlank() -> "Needs an address and a user."
        filled.user.isBlank() && !mayLackUser -> "Needs a user, such as root."
        filled.portNumber == null -> "The port is a number from 1 to 65535."
        else -> null
    }
}

data class Saving(val id: String, val connect: Boolean)

/** `id` is `new` to add a host. */
class EditHostViewModel(private val graph: AppGraph, id: String, address: String) : ViewModel() {
    private val old = graph.servers.find(id)
    private val oldJump = old?.jumps?.firstOrNull().orEmpty()

    val adding = old == null

    /** A synced host may leave the user to the ssh config of the computer it came from. */
    val mayLackUser = old?.user == ""

    private var start = HostForm(
        address = old?.host.orEmpty(),
        user = old?.user.orEmpty(),
        port = old?.port?.takeIf { it != 0 }?.toString().orEmpty(),
        name = old?.name?.takeIf { it != old.host }.orEmpty(),
        group = old?.group.orEmpty(),
        jump = oldJump
    )

    var form by mutableStateOf(start.copy(address = address.ifEmpty { start.address }).split())
        private set

    /** Set once, when the host is saved. */
    var saved by mutableStateOf<Saving?>(null)
        private set

    val changed get() = form != start

    val groups = graph.servers.all.map { it.group.trim() }.filter { it.isNotEmpty() }.distinct()
        .sortedWith(String.CASE_INSENSITIVE_ORDER)

    /** Every host that this one could go through. */
    val jumps = graph.servers.all.filter { it.id != old?.id }.map { it.asHost() }

    init {
        if (old != null) {
            viewModelScope.launch {
                val key = withContext(Dispatchers.IO) { graph.profiles.serverKey(old.id) }
                start = start.copy(key = key)
                form = form.copy(key = key)
            }
        }
    }

    fun edit(next: HostForm) {
        form = next
    }

    fun save(connect: Boolean) {
        val filled = form.split()
        if (filled.missing(mayLackUser) != null || saved != null) return
        val server = (old ?: Saved()).copy(
            name = filled.name.trim(),
            host = filled.address.trim(),
            port = filled.portNumber ?: return,
            user = filled.user.trim(),
            group = filled.group.trim(),
            jumps = if (filled.jump == oldJump) old?.jumps.orEmpty() else listOfNotNull(filled.jump.ifEmpty { null })
        )
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    graph.servers.put(server)
                    graph.profiles.chooseServerKey(server.id, filled.key)
                }
                // The next use logs in with what was saved.
                graph.connections.forget(server.id)
                saved = Saving(server.id, connect)
            } catch (failed: CoreException) {
                Toasts.show(failed.message ?: "Couldn’t save that.")
            }
        }
    }
}
