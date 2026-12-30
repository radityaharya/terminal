package app.terminal.phone

import androidx.navigation.NavHostController

/** The ways from one screen to another. */
class Nav(private val controller: NavHostController, private val graph: AppGraph) {
    fun back() {
        controller.popBackStack()
    }

    private fun go(route: String) = controller.navigate(route) { launchSingleTop = true }

    fun sync() = go("sync")

    fun keys() = go("keys")

    fun themes() = go("themes")

    fun editTheme(id: String) = go("theme/$id")

    fun editServer(id: String?) = go("edit/${id ?: "new"}")

    fun server(id: String) = go("server/$id")

    /** `name` is one of files, docker, monitor, zellij, ports, ai. */
    fun feature(id: String, name: String) = go("server/$id/$name")

    /**
     * A new terminal on a server, running `command` or the login shell. `command` goes to the
     * server's shell as it is, so quote what needs it.
     */
    fun newTerminal(serverId: String, command: String? = null, title: String? = null) {
        val server = graph.servers.find(serverId) ?: return
        terminal(graph.sessions.open(server, command, title).key)
    }

    /** The terminal that is open on a server, or a new one. */
    fun openTerminal(serverId: String) = graph.sessions.of(serverId).lastOrNull()?.let { terminal(it.key) } ?: newTerminal(serverId)

    fun terminal(sessionKey: String) = go("terminal/$sessionKey")
}
