package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.terminal.phone.graphViewModel
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Stepper
import app.terminal.phone.ui.Tone
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.ScrollText
import com.composables.icons.lucide.Trash2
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
internal fun ServiceContent(server: String, name: String, state: ServiceState, changing: Changing, calls: ServiceCalls) {
    Screen(
        name,
        onBack = calls.back,
        subtitle = server,
        bottom = { ActionButton("Logs", calls.logs, Modifier.fillMaxWidth(), icon = Lucide.ScrollText) }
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
            Controls(tasks, busy != null, calls)
        }
    }
}

@Composable
private fun Tasks(tasks: List<DockerTask>, working: String?) {
    val wanted = tasks.filter { it.desired == "running" }
    val running = wanted.count { it.state == "running" }
    Card {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                "$running of ${wanted.size} tasks running",
                Modifier.weight(1f),
                style = Type.heading,
                color = colors.foreground
            )
            if (working != null) Working(working)
        }
    }
    Group("Tasks") {
        if (tasks.isEmpty()) {
            Text("No tasks yet", Modifier.padding(16.dp), style = Type.small, color = colors.mutedForeground)
        }
        tasks.forEachIndexed { index, task ->
            ListRow(
                title = task.name,
                subtitle = taskLine(task),
                divider = index > 0,
                trailing = {
                    val tone = when (task.state) {
                        "running", "complete" -> Tone.Good
                        "failed", "rejected" -> Tone.Bad
                        else -> Tone.Neutral
                    }
                    Badge(task.state.replaceFirstChar(Char::uppercase), tone)
                }
            )
        }
    }
}

@Composable
private fun Controls(tasks: List<DockerTask>, busy: Boolean, calls: ServiceCalls) {
    val wanted = tasks.count { it.desired == "running" }
    // Null while it follows what the swarm wants now.
    var chosen by rememberSaveable { mutableStateOf<Int?>(null) }
    var image by rememberSaveable { mutableStateOf(tasks.firstOrNull()?.image.orEmpty()) }
    val replicas = chosen ?: wanted
    Card("Change") {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Replicas", Modifier.weight(1f), style = Type.strong, color = colors.foreground)
            Stepper(replicas, 0..maxOf(MOST_REPLICAS, wanted), "One replica fewer", "One replica more") { chosen = it }
        }
        ActionButton(
            if (replicas == wanted) "Scale" else "Scale to $replicas",
            { calls.scale(replicas.toUInt()) },
            Modifier.fillMaxWidth(),
            ButtonKind.Secondary,
            enabled = replicas != wanted && !busy
        )
        Field(image, { image = it }, "Image", exact = true)
        ActionButton(
            "Update image",
            { calls.update(image.trim()) },
            Modifier.fillMaxWidth(),
            ButtonKind.Secondary,
            enabled = image.isNotBlank() && !busy
        )
        ActionButton("Replace tasks", calls.replace, Modifier.fillMaxWidth(), ButtonKind.Outline, enabled = !busy)
        ActionButton("Roll back", calls.rollback, Modifier.fillMaxWidth(), ButtonKind.Outline, enabled = !busy)
    }
    ActionButton(
        "Remove service",
        calls.remove,
        Modifier.fillMaxWidth(),
        ButtonKind.Destructive,
        enabled = !busy,
        icon = Lucide.Trash2
    )
}

private fun taskLine(task: DockerTask): String {
    val node = task.node.ifEmpty { "No node yet" }
    // What it is meant to be is only worth a word when it is meant to end.
    val desired = task.desired.takeUnless { it == "running" }?.let { "wanted $it" }
    return listOfNotNull(node, task.since.ifEmpty { null }, desired, task.error).joinToString(" · ")
}
