package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import kotlinx.coroutines.delay
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerTask

/**
 * One service of the swarm: how many of its tasks run, the image it runs, what can change it, and
 * its tasks. Its tasks are read again every few seconds.
 */
@Composable
internal fun ServiceContent(ctx: DockerCtx, id: String, name: String, version: Int) {
    val scope = rememberCoroutineScope()
    var tasks by remember { mutableStateOf<List<DockerTask>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var replicas by remember { mutableStateOf("") }
    var image by remember { mutableStateOf("") }
    var ask by remember { mutableStateOf<Ask?>(null) }

    LaunchedEffect(version) {
        while (true) {
            fetch { ctx.connection.dockerServiceTasks(id) }
                .onSuccess {
                    tasks = it
                    error = null
                    if (image.isEmpty()) image = it.firstOrNull()?.image.orEmpty()
                }
                .onFailure { error = it.message ?: "Couldn’t read the tasks." }
            delay(3_000)
        }
    }

    val list = tasks
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        notice?.let { Notice(it) }
        error?.let { Notice(it, retry = ctx.changed) }
        if (list == null && error == null) Loading("Reading the tasks…")
        if (list != null) {
            val running = list.count { it.desired == "running" && it.state == "running" }
            val wanted = list.count { it.desired == "running" }

            Card("Replicas") {
                Text("$running of $wanted tasks running", style = Type.strong, color = colors.foreground)
                Field(
                    value = replicas,
                    onChange = { replicas = it },
                    label = "Replicas",
                    options = KeyboardOptions(keyboardType = KeyboardType.Number)
                )
                ActionButton("Scale", {
                    val count = replicas.trim().toUIntOrNull()
                    if (count == null) {
                        notice = "Type how many tasks you want, as a whole number."
                    } else {
                        notice = null
                        ask = Ask("Scale to $count?", "Docker starts or stops tasks until there are $count.", "Scale", false) {
                            ctx.connection.dockerServiceScale(id, count)
                        }
                    }
                }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
            }

            Card("Image") {
                Field(value = image, onChange = { image = it }, label = "Image")
                ActionButton("Update image", {
                    val chosen = image.trim()
                    notice = null
                    ask = Ask("Update the image?", "Its tasks are replaced with $chosen.", "Update image", false) {
                        ctx.connection.dockerServiceUpdate(id, chosen)
                    }
                }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
                ActionButton("Replace tasks", {
                    notice = null
                    ask = Ask("Replace the tasks?", "Each task is made again with the same settings, a few at a time.", "Replace", false) {
                        ctx.connection.dockerServiceUpdate(id, null)
                    }
                }, Modifier.fillMaxWidth(), ButtonKind.Outline)
            }

            Group {
                ListRow(
                    title = "View logs",
                    subtitle = "The last lines, then new ones as they come",
                    divider = false,
                    onClick = { ctx.open(DockerPage.ServiceLog(id, name)) }
                )
                ListRow(
                    title = "Roll back",
                    subtitle = "Go back to the settings Docker kept before the last change",
                    divider = true,
                    onClick = {
                        ask = Ask("Roll back?", "Its tasks go back to the settings from before the last change.", "Roll back") {
                            ctx.connection.dockerServiceRollback(id)
                        }
                    }
                )
                ListRow(
                    title = "Remove service",
                    subtitle = "Its tasks stop. Volumes stay.",
                    divider = true,
                    onClick = {
                        ask =
                            Ask(
                                "Remove this service?",
                                "Its tasks stop and it is gone. Docker keeps its volumes.",
                                "Remove",
                                true,
                                leave = true
                            ) {
                                ctx.connection.dockerRemove(DockerItem.SERVICE, id)
                            }
                    }
                )
            }

            Group("Tasks") {
                if (list.isEmpty()) {
                    Text(
                        "No tasks yet.",
                        Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                        style = Type.small,
                        color = colors.mutedForeground
                    )
                }
                list.forEachIndexed { index, task ->
                    ListRow(
                        title = task.name,
                        subtitle = taskLine(task),
                        divider = index > 0,
                        trailing = { StateTag(task.state) }
                    )
                }
            }
        }
    }

    ask?.let { pending ->
        Confirm(pending.title, pending.detail, pending.action, onDismiss = { ask = null }, destructive = pending.destructive) {
            notice = null
            scope.change(pending.perform, { notice = it }, if (pending.leave) ctx.back else ctx.changed)
        }
    }
}

private fun taskLine(task: DockerTask): String {
    val node = task.node.ifEmpty { "No node yet" }
    val since = if (task.since.isEmpty()) "" else " ${task.since}"
    val error = task.error?.let { " · $it" }.orEmpty()
    return "$node · ${task.desired}$since$error"
}
