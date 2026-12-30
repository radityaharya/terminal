package app.terminal.phone.docker

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.CardRow
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer

internal class ContainerCalls(
    val filter: (Health) -> Unit,
    val toggle: (String) -> Unit,
    val open: (DockerContainer) -> Unit,
    val project: (ContainerGroup) -> Unit,
    val copy: (String) -> Unit,
    val retry: (DockerProblem) -> Unit,
    val retryChange: (Change) -> Unit,
    val search: (String) -> Unit,
    val logs: (DockerContainer) -> Unit,
    val shell: (DockerContainer) -> Unit,
    val act: (DockerContainer, DockerAction) -> Unit
)

/** The containers, with the search under the thumb. */
@Composable
internal fun ContainersContent(
    server: String,
    state: DockerState,
    changing: Changing,
    calls: ContainerCalls,
    onTab: (String) -> Unit,
    onBack: () -> Unit,
    onRefresh: () -> Unit
) {
    var menu by remember { mutableStateOf<String?>(null) }
    val list = (state.containers as? Containers.Ready)?.list.orEmpty()
    DockerHome(
        server,
        state.tab,
        onTab,
        onBack,
        state.refreshing,
        onRefresh,
        bottom = { if (list.isNotEmpty()) BottomBar { SearchBar(state.query, calls.search, "Search by name or image") } }
    ) {
        ContainerList(state, changing, calls) { menu = it.id }
    }
    list.find { it.id == menu }?.let { ContainerMenu(it, it.id in changing.busy, calls) { menu = null } }
}

/** A summary that filters, then each Compose project with its containers. */
@Composable
private fun ContainerList(state: DockerState, changing: Changing, calls: ContainerCalls, onMore: (DockerContainer) -> Unit) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 16.dp)) {
        when (val containers = state.containers) {
            Containers.Loading -> item(key = "loading") { Skeleton(6) }

            is Containers.Failed -> item(key = "failed") {
                ProblemCard(containers.problem, calls.copy) { calls.retry(containers.problem) }
            }

            is Containers.Ready -> {
                changing.failed?.let { (change, why) ->
                    item(key = "change-failed") {
                        Column(Modifier.padding(bottom = 12.dp)) {
                            Notice(change.failure(why), retry = { calls.retryChange(change) })
                        }
                    }
                }
                containers.stale?.let { problem ->
                    item(key = "stale") {
                        Column(Modifier.padding(bottom = 12.dp)) {
                            Notice(problem.sentence, warning = true, retry = { calls.retry(problem) })
                        }
                    }
                }
                ready(containers.list, state, changing, calls, onMore)
            }
        }
    }
}

private fun LazyListScope.ready(
    list: List<DockerContainer>,
    state: DockerState,
    changing: Changing,
    calls: ContainerCalls,
    onMore: (DockerContainer) -> Unit
) {
    if (list.isEmpty()) {
        item(key = "empty") { Empty("No containers", "Containers show here once Docker has made one.") }
        return
    }
    item(key = "summary") { Summary(list, state.filter, calls.filter) }
    val query = state.query.trim()
    val groups = grouped(list, state.filter, query)
    if (groups.isEmpty()) {
        item(key = "none") {
            if (query.isNotEmpty()) {
                val kind = state.filter?.word?.lowercase()?.plus(" ").orEmpty()
                Empty("No ${kind}containers match “$query”") {
                    ActionButton("Clear search", { calls.search("") }, kind = ButtonKind.Outline)
                }
                return@item
            }
            Empty("No ${state.filter?.word?.lowercase()} containers") {
                state.filter?.let { ActionButton("Show all", { calls.filter(it) }, kind = ButtonKind.Outline) }
            }
        }
    }
    for (group in groups) {
        // A match is never hidden in a folded project.
        val open = query.isNotEmpty() || group.key !in state.collapsed
        item(key = "group-${group.key}") {
            GroupHeader(group, open, { calls.toggle(group.key) }, group.project?.let { { calls.project(group) } })
        }
        if (open) {
            val members = group.members
            members.forEachIndexed { index, container ->
                item(key = "container-${container.id}") {
                    CardRow(first = index == 0, last = index == members.lastIndex) {
                        ContainerRow(container, changing.busy[container.id], { calls.open(container) }) { onMore(container) }
                    }
                }
            }
        }
    }
}

/** The project's name, how much of it runs, folding, and what can be done to all of it. */
@Composable
private fun GroupHeader(group: ContainerGroup, open: Boolean, onToggle: () -> Unit, onMore: (() -> Unit)?) {
    val turn by animateFloatAsState(if (open) 0f else -90f)
    Row(Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).heightIn(min = 48.dp).clickable(onClickLabel = if (open) "Fold" else "Unfold", onClick = onToggle)
                .semantics { stateDescription = if (open) "Open" else "Folded" }.padding(start = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Icon(Lucide.ChevronDown, null, Modifier.size(18.dp).rotate(turn), tint = colors.mutedForeground)
            Text(
                group.project ?: "Not in a project",
                Modifier.weight(1f, fill = false),
                style = Type.heading,
                color = colors.foreground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Text("${group.running} of ${group.members.size} running", style = Type.tiny, color = colors.mutedForeground, maxLines = 1)
        }
        if (onMore != null) IconAction(Lucide.Ellipsis, "Actions for ${group.project}", onMore)
    }
}
