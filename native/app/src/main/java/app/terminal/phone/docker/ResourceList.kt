package app.terminal.phone.docker

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Badge
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.CardRow
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.listPadding
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2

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
                Column(Modifier.padding(bottom = 12.dp)) { Notice(change.failure(why), retry = { onRetry(change) }) }
            }
        }
        when (state) {
            Resources.Loading -> item(key = "loading") { Skeleton(6) }

            is Resources.Failed -> item(key = "failed") { ProblemCard(state.problem, onCopy) { onRetry(null) } }

            is Resources.Ready -> {
                state.stale?.let { problem ->
                    item(key = "stale") {
                        Column(Modifier.padding(bottom = 12.dp)) {
                            Notice(problem.sentence, warning = true, retry = { onRetry(null) })
                        }
                    }
                }
                if (state.list.isEmpty()) {
                    item(key = "empty") {
                        val (title, hint) = EMPTY.getValue(kind)
                        Empty(title, hint)
                    }
                }
                itemsIndexed(state.list, key = { _, resource -> resource.id }) { index, resource ->
                    CardRow(first = index == 0, last = index == state.list.lastIndex) {
                        val working = changing.busy[resource.id]
                        ListRow(
                            title = resource.title,
                            subtitle = resource.subtitle,
                            divider = false,
                            onClick = { chosen = resource },
                            trailing = {
                                if (working != null) Working(working) else resource.tag?.let { Badge(it) }
                            }
                        )
                    }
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
            Column(Modifier.padding(horizontal = 4.dp)) {
                Text(detail.words, style = Type.small, color = colors.mutedForeground)
                detail.names.forEach { Text(it, style = Type.mono, color = colors.foreground) }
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
                ButtonKind.Destructive,
                icon = Lucide.Trash2
            )
        }
    }
}
