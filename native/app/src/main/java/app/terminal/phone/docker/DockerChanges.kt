package app.terminal.phone.docker

import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer

internal fun Change.then(next: () -> Unit) = Change(title, detail, action, working, keys, destructive, icon, {
    done()
    next()
}, perform)

internal fun containerChange(container: DockerContainer, action: DockerAction): Change {
    val name = container.label
    fun change(title: String, detail: String, word: String, working: String, destructive: Boolean = true) =
        Change(title, detail, word, working, listOf(container.id), destructive) { it.dockerContainerAct(container.id, action) }
    return when (action) {
        DockerAction.START -> change("Start $name?", "It runs again with the settings it was made with.", "Start", "Starting…", false)

        DockerAction.STOP -> change("Stop $name?", "It gets a chance to end what it is doing. Its data stays.", "Stop", "Stopping…")

        DockerAction.RESTART ->
            change("Restart $name?", "It stops and starts again, so what it is doing is cut short.", "Restart", "Restarting…")

        DockerAction.REMOVE -> Change(
            "Remove ${container.name}?",
            "The container is deleted. Volumes it uses stay.",
            "Remove",
            "Removing…",
            listOf(container.id),
            icon = Lucide.Trash2
        ) { it.dockerContainerAct(container.id, action) }
    }
}

internal fun projectChange(name: String, members: List<DockerContainer>, action: DockerAction): Change {
    fun change(title: String, detail: String, word: String, working: String, destructive: Boolean = true) =
        Change(title, detail, word, working, members.map { it.id }, destructive) { it.dockerProjectAct(name, action) }
    return when (action) {
        DockerAction.START -> change("Start $name?", "Its containers start in Compose’s order.", "Start all", "Starting…", false)

        DockerAction.STOP -> change("Stop $name?", "Its containers stop. Their data stays.", "Stop all", "Stopping…")

        DockerAction.RESTART ->
            change("Restart $name?", "Its containers stop and start again, in Compose’s order.", "Restart all", "Restarting…")

        DockerAction.REMOVE ->
            change("Take down $name?", "Its containers and networks are removed. Its volumes stay.", "Take down", "Removing…")
    }
}
