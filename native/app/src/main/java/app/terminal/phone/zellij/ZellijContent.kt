package app.terminal.phone.zellij

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.terminal.phone.files.Waiting
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Fab
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Refreshable
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Trash2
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
internal fun ZellijContent(state: ZellijState, actions: ZellijActions = ZellijActions()) {
    val ready = state.zellij as? Zellij.Ready
    val start = { actions.show(ZellijSheet.New(freeName(ready?.list?.sessions.orEmpty().map { it.name }))) }
    Screen(
        "Zellij",
        onBack = actions.back,
        subtitle = state.server,
        scroll = false,
        // With no sessions, the button to make one is in the middle of the page.
        fab = if (ready != null && ready.list.sessions.isNotEmpty() && state.busy == null) {
            { Box(Modifier.navigationBarsPadding()) { Fab(Lucide.Plus, "New session", start) } }
        } else {
            null
        }
    ) {
        when (val zellij = state.zellij) {
            Zellij.Reading -> Page {
                Waiting("Reading sessions on ${state.server}…", rows = 3)
            }

            is Zellij.Failed -> Page { Notice(zellij.message, retry = { actions.refresh(false) }) }

            Zellij.Missing -> Page { Install("Zellij isn’t on this server. Install it with this command, then check again.", actions) }

            is Zellij.TooOld -> Page {
                Install("Zellij ${zellij.version} is too old to manage here, so update it to 0.39 or newer.", actions)
            }

            is Zellij.Ready -> Sessions(state, zellij.list, actions, start)
        }
    }
    state.sheet?.let { ZellijSheets(it, ready?.list, actions) }
}

@Composable
private fun Page(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
}

/** What to run on the server, and a way to look again after. */
@Composable
private fun Install(why: String, actions: ZellijActions) {
    Card {
        Text(why, style = Type.body, color = colors.foreground)
        Text(
            INSTALL,
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted).padding(12.dp),
            style = Type.mono,
            color = colors.foreground
        )
        ActionButton("Copy command", { actions.copy(INSTALL) }, Modifier.fillMaxWidth(), icon = Lucide.Copy)
        ActionButton("Check again", { actions.refresh(false) }, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun Sessions(state: ZellijState, list: ZellijList, actions: ZellijActions, start: () -> Unit) {
    Refreshable(state.refreshing, { actions.refresh(true) }) {
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 112.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            state.busy?.let { busy ->
                item("/busy") {
                    Card {
                        Text(busy, style = Type.strong, color = colors.foreground)
                        LinearProgressIndicator(Modifier.fillMaxWidth(), color = colors.foreground, trackColor = colors.muted)
                    }
                }
            }
            state.problem?.let {
                item("/problem") {
                    val retry = { actions.refresh(false) }
                    Notice(it, retry = retry.takeIf { state.unread })
                }
            }
            if (list.sessions.isEmpty() && state.busy == null) {
                item("/empty") {
                    Empty("No sessions yet", "A session keeps running on the server when you leave it.") {
                        ActionButton("New session", start, Modifier.padding(top = 8.dp).fillMaxWidth(), icon = Lucide.Plus)
                    }
                }
            }
            val (ended, running) = list.sessions.partition { it.ended }
            section("Running", running, actions)
            section("Ended", ended, actions)
        }
    }
}

private fun LazyListScope.section(title: String, sessions: List<ZellijSession>, actions: ZellijActions) {
    if (sessions.isEmpty()) return
    item("/$title") { Text(title, Modifier.padding(start = 4.dp, top = 8.dp), style = Type.label, color = colors.mutedForeground) }
    items(sessions, key = { it.name }) { SessionCard(it, actions) }
}

@Composable
private fun SessionCard(session: ZellijSession, actions: ZellijActions) {
    val start = { actions.start(session.name, if (session.ended) ZellijMode.REVIVE else ZellijMode.ATTACH) }
    Group {
        ListRow(
            title = session.name,
            subtitle = statusText(session),
            divider = false,
            tile = true,
            onClick = start.takeIf { session.usable },
            trailing = { if (session.usable) SessionActions(session, actions, start) }
        )
    }
}

/** What a press on the row does, in a word, and the rest beside it. */
@Composable
private fun SessionActions(session: ZellijSession, actions: ZellijActions, start: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        ActionButton(if (session.ended) "Restore" else "Attach", start, kind = ButtonKind.Secondary)
        if (session.ended) {
            IconAction(Lucide.Trash2, "Delete ${session.name}", { actions.show(ZellijSheet.Delete(session)) })
        } else {
            IconAction(Lucide.EllipsisVertical, "More for ${session.name}", { actions.show(ZellijSheet.More(session)) })
        }
    }
}
