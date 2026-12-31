package app.terminal.phone.docker

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.listPadding

private val EMPTY = mapOf(
    "images" to ("No images" to "Images show here once one is pulled or built."),
    "volumes" to ("No volumes" to "Volumes keep data that containers write."),
    "networks" to ("No networks" to "Networks let containers talk to each other.")
)

/** Images, volumes or networks. A tap shows the details and the removal. */
@Composable
internal fun ResourceList(
    kind: String,
    state: Resources,
    changing: Changing,
    onRemove: (Change) -> Unit,
    onRetry: (Change?) -> Unit,
    onCopy: (String) -> Unit
) {
    var chosen by remember(kind) { mutableStateOf<Resource?>(null) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = listPadding()) {
        changing.failed?.let { (change, why) ->
            item(key = "change-failed") {
                Notice(change.failure(why), retry = { onRetry(change) })
            }
        }
        when (state) {
            Resources.Loading -> item(key = "loading") { Skeleton(6, Modifier.padding(horizontal = ROW_MARGIN)) }

            is Resources.Failed -> item(key = "failed") { ProblemCard(state.problem, onCopy) { onRetry(null) } }

            is Resources.Ready -> {
                state.stale?.let { problem ->
                    item(key = "stale") {
                        Notice(problem.sentence, warning = true, retry = { onRetry(null) })
                    }
                }
                if (state.list.isEmpty()) {
                    item(key = "empty") {
                        val (title, hint) = EMPTY.getValue(kind)
                        Empty(title, hint)
                    }
                }
                items(state.list, key = { it.id }) { resource ->
                    ListRow(
                        resource.title,
                        value = changing.busy[resource.id] ?: resource.tag ?: resource.subtitle,
                        since = resource.since,
                        onClick = { chosen = resource }
                    )
                }
            }
        }
    }
    chosen?.let { resource -> ResourceSheet(resource, { chosen = null }, onRemove) }
}

/** What something is, and the way to remove it, last. */
@Composable
internal fun ResourceSheet(resource: Resource, onDismiss: () -> Unit, onRemove: (Change) -> Unit) {
    Sheet(onDismiss, resource.title, resource.subtitle) {
        resource.details.forEach { detail ->
            Column {
                Text(detail.words, style = Type.small, color = colors.mutedForeground)
                detail.names.forEach { Text(it, style = Type.body, color = colors.foreground) }
            }
        }
        resource.removal?.let { removal ->
            ActionButton(
                "Remove",
                {
                    onDismiss()
                    onRemove(removal)
                },
                Modifier.fillMaxWidth(),
                ButtonKind.Destructive
            )
        }
    }
}
