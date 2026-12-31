package app.terminal.phone.docker

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Dot
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Standing
import app.terminal.phone.ui.Stepper
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.ink
import uniffi.terminal_core.DockerTask

private const val MOST_REPLICAS = 999

internal class ServiceCalls(
    val back: () -> Unit,
    val logs: () -> Unit,
    val scale: (UInt) -> Unit,
    val update: (String) -> Unit,
    val replace: () -> Unit,
    val rollback: () -> Unit,
    val remove: () -> Unit,
    val retry: (Change) -> Unit,
    /** Reads the tasks again, logging in if need be. */
    val reread: () -> Unit
)

@Composable
internal fun ServicePage(server: Saved, page: DockerPage.Service, onLogs: () -> Unit, onBack: () -> Unit) {
    val model = graphViewModel("service-${server.id}-${page.id}") { ServiceViewModel(page.id) { it.connections.get(server) } }
    val state by model.state.collectAsStateWithLifecycle()
    val changing by model.changes.state.collectAsStateWithLifecycle()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { model.watch() } }
    ServiceContent(
        server.title,
        page.name,
        state,
        changing,
        ServiceCalls(onBack, onLogs, model::scale, model::update, model::replace, model::rollback, {
            model.remove(onBack)
        }, model.changes::run, model::retry)
    )
    changing.asking?.let { change ->
        ConfirmChange(change, model.changes)
    }
}

/** One service: how many of its tasks run, what can change it, and its tasks. */
@Composable
internal fun ServiceContent(
    server: String,
    name: String,
    state: ServiceState,
    changing: Changing,
    calls: ServiceCalls,
    startReplicas: Int? = null
) {
    Screen(
        name,
        onBack = calls.back,
        subtitle = server,
        bottom = { ActionButton("Logs", calls.logs, Modifier.fillMaxWidth()) }
    ) {
        changing.failed?.let { (change, why) ->
            Notice(change.failure(why), retry = { calls.retry(change) })
        }
        state.failure?.let { Notice(it.sentence, warning = state.tasks != null, retry = calls.reread) }
        val tasks = state.tasks
        if (tasks == null) {
            if (state.failure == null) Skeleton(4)
        } else {
            val busy = changing.busy.values.firstOrNull()
            Tasks(tasks, busy)
            Controls(tasks, busy != null, calls, startReplicas)
        }
    }
}

@Composable
private fun Tasks(tasks: List<DockerTask>, working: String?) {
    val wanted = tasks.filter { it.desired == "running" }
    Standing(working ?: "${wanted.count { it.state == "running" }} of ${wanted.size} running")
    Group("Tasks") {
        if (tasks.isEmpty()) Empty("No tasks yet")
        for (task in tasks) {
            val tone = when (task.state) {
                "running", "complete" -> Tone.Good
                "failed", "rejected" -> Tone.Bad
                else -> Tone.Neutral
            }
            val state = task.state.replaceFirstChar(Char::uppercase)
            ListRow(
                task.name,
                taskLine(task),
                value = state.takeUnless { tone == Tone.Good },
                subtitleColor = if (tone == Tone.Bad) colors.destructive else colors.mutedForeground,
                since = shortAge(task.since),
                dot = Dot(tone.ink(), state)
            )
        }
    }
}

@Composable
private fun Controls(tasks: List<DockerTask>, busy: Boolean, calls: ServiceCalls, startReplicas: Int?) {
    val wanted = tasks.count { it.desired == "running" }
    // Null while it follows what the swarm wants now.
    var chosen by rememberSaveable { mutableStateOf(startReplicas) }
    var imaging by rememberSaveable { mutableStateOf(false) }
    val image = tasks.firstOrNull()?.image.orEmpty()
    val replicas = chosen ?: wanted

    /** A row that does something, which it can't while another change runs. */
    fun press(action: () -> Unit) = if (busy) null else action
    Group("Change") {
        ListRow("Replicas", trailing = {
            Stepper(replicas, 0..maxOf(MOST_REPLICAS, wanted), "One replica fewer", "One replica more") { chosen = it }
        })
        if (replicas != wanted && !busy) {
            ActionButton(
                "Scale to $replicas",
                { calls.scale(replicas.toUInt()) },
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp)
            )
        }
        ListRow("Image", subtitle = image, onClick = press { imaging = true })
        ListRow("Replace tasks", subtitle = "Makes each one again, a few at a time", onClick = press(calls.replace))
        ListRow("Roll back", subtitle = "Returns to before the last change", onClick = press(calls.rollback))
    }
    if (!busy) {
        ActionButton(
            "Remove service",
            calls.remove,
            Modifier.fillMaxWidth().padding(top = 12.dp),
            ButtonKind.Destructive
        )
    }
    if (imaging) ImageSheet(image, { imaging = false }, calls.update)
}

@Composable
internal fun ImageSheet(current: String, onDismiss: () -> Unit, onUpdate: (String) -> Unit) {
    var image by rememberSaveable { mutableStateOf(current) }
    Sheet(onDismiss, "Image", "Its tasks are replaced with ones made from this.") {
        // Two lines, so that the tag at the end of a long name shows. A name has no line breaks.
        Field(image, { image = it.replace("\n", "") }, "Image name and tag", lines = 2, exact = true)
        ActionButton(
            "Update image",
            {
                onDismiss()
                onUpdate(image.trim())
            },
            Modifier.fillMaxWidth(),
            enabled = image.isNotBlank()
        )
    }
}

private fun taskLine(task: DockerTask): String {
    val node = task.node.ifEmpty { "No node yet" }
    // What it is meant to be is only worth a word when it is meant to end.
    val desired = task.desired.takeUnless { it == "running" }?.let { "wanted $it" }
    return listOfNotNull(node, desired, task.error).joinToString(" · ")
}
