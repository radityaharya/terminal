package app.terminal.phone

import androidx.navigation.NavHostController
import app.terminal.phone.terminal.Sessions

/** The ways from one screen to another. */
class Nav(private val controller: NavHostController) {
    fun back() {
        controller.popBackStack()
    }

    private fun go(route: String) = controller.navigate(route) { launchSingleTop = true }

    fun sync() = go("sync")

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
        val server = Net.servers.find(serverId) ?: return
        go("terminal/${Sessions.open(server, command, title)}")
    }

    fun terminal(sessionKey: String) = go("terminal/$sessionKey")
}
