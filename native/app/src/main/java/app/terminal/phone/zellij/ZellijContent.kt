package app.terminal.phone.zellij

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.files.Waiting
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Dot
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.PromptProblem
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.SearchBar
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.ServerCommand
import app.terminal.phone.ui.Standing
import app.terminal.phone.ui.TextAction
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import uniffi.terminal_core.ZellijList
import uniffi.terminal_core.ZellijMode
import uniffi.terminal_core.ZellijSession

/** How Zellij is installed or brought up to date on a server that has Rust. */
internal const val INSTALL = "cargo install --locked zellij"

internal class ZellijActions(
    val back: () -> Unit = {},
    val refresh: (pulled: Boolean) -> Unit = {},
    val show: (ZellijSheet?) -> Unit = {},
    val start: (name: String, mode: ZellijMode) -> Unit = { _, _ -> },
    val end: (ZellijSession) -> Unit = {},
    val delete: (ZellijSession) -> Unit = {},
    val copy: (String) -> Unit = {}
)

@Composable
internal fun ZellijContent(state: ZellijState, actions: ZellijActions = ZellijActions(), typed: String = "") {
    val zellij = state.zellij
    Screen("Zellij", onBack = actions.back, subtitle = state.server, scroll = false) {
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (zellij) {
                Zellij.Reading -> Column { Waiting("Reading sessions on ${state.server}…", rows = 3) }

                is Zellij.Failed -> Box(Modifier.padding(horizontal = 8.dp)) {
                    Notice(zellij.message, retry = { actions.refresh(false) })
                }

                Zellij.Missing -> Install("Zellij isn’t here", "Run this on the server, then check again.", actions)

                is Zellij.TooOld -> Install("Zellij is too old", "It is ${zellij.version}, and this needs 0.39 or newer.", actions)

                is Zellij.Ready -> Sessions(state, zellij.list, actions)
            }
        }
        if (zellij is Zellij.Ready && state.busy == null) {
            BottomBar { NamePrompt(typed, zellij.list.sessions.map { it.name }, actions) }
        }
    }
    state.sheet?.let { ZellijSheets(it, actions) }
}

/** What to run on the server, and a way to look again after. */
@Composable
private fun Install(title: String, why: String, actions: ZellijActions) {
    Column(Modifier.padding(horizontal = 24.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Standing(title, why)
        ServerCommand(INSTALL, actions.copy)
        ActionButton("Check again", { actions.refresh(false) }, Modifier.fillMaxWidth())
    }
}

@Composable
private fun Sessions(state: ZellijState, list: ZellijList, actions: ZellijActions) {
    Refreshable(state.refreshing, { actions.refresh(true) }) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 16.dp)) {
            // Its keys start with a slash, which no session can be called.
            state.busy?.let { item("/busy") { SectionTitle(it) } }
            state.problem?.let { problem ->
                item("/problem") { Notice(problem, retry = { actions.refresh(false) }.takeIf { state.unread }) }
            }
            if (list.sessions.isEmpty() && state.busy == null) {
                item("/empty") { Empty("No sessions yet", "Name one below. It keeps running on the server when you leave it.") }
            }
            val (ended, running) = list.sessions.partition { it.ended }
            items(running, key = { it.name }) { SessionRow(it, actions) }
            if (ended.isNotEmpty()) item("/ended") { SectionTitle("Ended") }
            items(ended, key = { it.name }) { SessionRow(it, actions) }
        }
    }
}

/** A tap goes to the session, or brings back one that ended. */
@Composable
private fun SessionRow(session: ZellijSession, actions: ZellijActions) {
    val clients = session.clients?.toInt() ?: 0
    ListRow(
        session.name,
        "Its name can’t be used here".takeUnless { session.usable },
        value = when {
            !session.usable -> null
            session.ended -> "Tap to restore"
            clients > 1 -> "$clients attached"
            clients == 1 -> "Attached"
            else -> null
        },
        since = shortAge(session.age),
        dot = if (session.ended) Dot(colors.mutedForeground, "Ended") else Dot(colors.success, "Running"),
        onLongClickLabel = "Actions",
        onLongClick = { actions.show(ZellijSheet.More(session)) },
        onClick = { actions.start(session.name, session.mode) }.takeIf { session.usable }
    )
}

@Composable
private fun NamePrompt(typed: String, taken: List<String>, actions: ZellijActions) {
    var name by rememberSaveable { mutableStateOf(typed) }
    val problem = if (name.isEmpty()) null else nameProblem(name, taken)
    val go = {
        if (name.isNotEmpty() && problem == null) {
            actions.start(name, ZellijMode.CREATE)
            name = ""
        }
    }
    if (problem != null) PromptProblem(problem)
    SearchBar(name, { name = it }, "new session name", onGo = go, trailing = { TextAction("Start", problem == null, go) }) {
        IconAction(Lucide.Plus, "New session with a made-up name", { actions.start(freeName(taken), ZellijMode.CREATE) })
    }
}
