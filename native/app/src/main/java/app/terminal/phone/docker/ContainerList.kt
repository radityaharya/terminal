package app.terminal.phone.docker

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.ChoiceSheet
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.plural
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide
import uniffi.terminal_core.DockerAction
import uniffi.terminal_core.DockerContainer

internal class ContainerCalls(
    val filter: (Health?) -> Unit,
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
    var filtering by remember { mutableStateOf(false) }
    val list = (state.containers as? Containers.Ready)?.list.orEmpty()
    DockerHome(
        server,
        state.tab,
        onTab,
        onBack,
        state.refreshing,
        onRefresh,
        bottom = { if (list.isNotEmpty()) BottomBar { SearchBar(state.query, calls.search, "name or image") } },
        actions = { if (list.isNotEmpty()) IconAction(Lucide.Ellipsis, "Which to show", { filtering = true }) }
    ) {
        ContainerList(state, changing, calls) { menu = it.id }
    }
    list.find { it.id == menu }?.let { ContainerMenu(it, it.id in changing.busy, calls) { menu = null } }
    if (filtering) FilterSheet(list, state.filter, { filtering = false }, calls.filter)
}

/** Which containers to show, with how many there are of each. */
@Composable
internal fun FilterSheet(list: List<DockerContainer>, filter: Health?, onDismiss: () -> Unit, onFilter: (Health?) -> Unit) {
    val options = Health.entries.map { health -> health.name to "${health.word}, ${list.count { it.health == health }}" }
    ChoiceSheet("Show", listOf("" to "All, ${list.size}") + options, filter?.name.orEmpty(), onDismiss) { name ->
        onFilter(Health.entries.find { it.name == name })
    }
}

/** Each Compose project with its containers. */
@Composable
private fun ContainerList(state: DockerState, changing: Changing, calls: ContainerCalls, onMore: (DockerContainer) -> Unit) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 16.dp)) {
        when (val containers = state.containers) {
            Containers.Loading -> item(key = "loading") { Skeleton(6, Modifier.padding(horizontal = ROW_MARGIN)) }

            is Containers.Failed -> item(key = "failed") {
                ProblemCard(containers.problem, calls.copy) { calls.retry(containers.problem) }
            }

            is Containers.Ready -> {
                changing.failed?.let { (change, why) ->
                    item(key = "change-failed") {
                        Notice(change.failure(why), retry = { calls.retryChange(change) })
                    }
                }
                containers.stale?.let { problem ->
                    item(key = "stale") {
                        Notice(problem.sentence, warning = true, retry = { calls.retry(problem) })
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
    val query = state.query.trim()
    val filter = state.filter
    if (filter != null) {
        item(key = "filter") { SectionTitle("Only ${filter.word.lowercase()}", "Show all", onClick = { calls.filter(null) }) }
    }
    val groups = grouped(list, filter, query)
    if (groups.isEmpty()) {
        item(key = "none") {
            val kind = filter?.word?.lowercase()?.plus(" ").orEmpty()
            Empty(if (query.isEmpty()) "No ${kind}containers" else "No ${kind}containers match “$query”")
        }
    }
    for (group in groups) {
        // A match is never hidden in a folded project.
        val open = query.isNotEmpty() || group.key !in state.collapsed
        item(key = "group-${group.key}") { GroupHeader(group, open, calls) }
        if (open) {
            items(group.members, key = { "container-${it.id}" }) { container ->
                ContainerRow(container, changing.busy[container.id], { calls.open(container) }) { onMore(container) }
            }
        }
    }
}

/** The project's name and whether all of it is well. A tap opens what can be done to all of it, or unfolds it. */
@Composable
private fun GroupHeader(group: ContainerGroup, open: Boolean, calls: ContainerCalls) {
    val count = group.members.size
    val (note, ink) = when {
        group.unhealthy > 0 -> "${group.unhealthy} unhealthy" to colors.destructive
        !open -> plural(count, "container") to colors.mutedForeground
        group.running < count -> "${group.running} of $count running" to colors.mutedForeground
        else -> null to colors.mutedForeground
    }
    // Containers in no project have nothing in common to act on, so theirs only folds.
    val acts = open && group.project != null
    SectionTitle(
        group.project ?: "Not in a project",
        note,
        ink,
        onClickLabel = if (acts) {
            "Actions"
        } else if (open) {
            "Fold"
        } else {
            "Unfold"
        },
        onClick = { if (acts) calls.project(group) else calls.toggle(group.key) }
    )
}
