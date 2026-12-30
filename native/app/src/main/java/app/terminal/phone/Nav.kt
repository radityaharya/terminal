package app.terminal.phone

import android.net.Uri
import androidx.navigation.NavHostController
import app.terminal.phone.servers.HostMemory
import app.terminal.phone.terminal.Status

/** The ways from one screen to another. */
class Nav(private val controller: NavHostController, private val graph: AppGraph, private val hosts: HostMemory) {
    fun back() {
        controller.popBackStack()
    }

    private fun go(route: String) = controller.navigate(route) { launchSingleTop = true }

    fun hosts() = tab("hosts")

    /** Switches tabs. Each keeps where it was scrolled to, and Back from any of them leads to Hosts. */
    fun tab(route: String) = controller.navigate(route) {
        popUpTo("hosts") { saveState = true }
        launchSingleTop = true
        restoreState = true
    }

    fun sync() = go("sync")

    fun keys() = go("keys")

    fun themes() = go("themes")

    fun editTheme(id: String) = go("theme/$id")

    fun editServer(id: String?) = go("edit/${id ?: "new"}")

    fun newHost(address: String = "") = go("edit/new?address=${Uri.encode(address)}")

    /** `name` is one of files, docker, monitor, zellij, ports, ai, opencode. */
    fun feature(id: String, name: String) {
        hosts.use(id)
        go("server/$id/$name")
    }

    /**
     * A new terminal on a server, running `command` or the login shell. `command` goes to the
     * server's shell as it is, so quote what needs it.
     */
    fun newTerminal(serverId: String, command: String? = null, title: String? = null) {
        val server = graph.servers.find(serverId) ?: return
        hosts.use(serverId)
        terminal(graph.sessions.open(server, command, title).key)
    }

    /** The terminal that is open on a server, connecting again if it has ended, or a new one. */
    fun openTerminal(serverId: String) {
        val open = graph.sessions.of(serverId)
        val session = open.lastOrNull { it.status != Status.Over }
            ?: open.lastOrNull()?.also { it.reconnect() }
            ?: return newTerminal(serverId)
        hosts.use(serverId)
        terminal(session.key)
    }

    /** Closes every terminal of a server, leaving its screen first if it is shown. */
    fun closeTerminals(serverId: String) {
        val open = graph.sessions.of(serverId)
        val shown = controller.currentBackStackEntry?.arguments?.getString("key")
        if (open.any { it.key == shown }) back()
        open.forEach { graph.sessions.close(it.key) }
    }

    fun terminal(sessionKey: String) = go("terminal/$sessionKey")
}
