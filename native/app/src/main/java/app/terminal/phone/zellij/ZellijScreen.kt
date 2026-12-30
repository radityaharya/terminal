package app.terminal.phone.zellij

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connected
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.SquareTerminal
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.ZellijList
import uniffi.terminal_core.ZellijMode
import uniffi.terminal_core.ZellijOutcome
import uniffi.terminal_core.ZellijSession

/** Zellij's sessions on the server: attach, bring back, start, end and delete. */
@Composable
fun ZellijScreen(server: Saved, nav: Nav) {
    Screen("Zellij", onBack = nav::back) {
        Connected(server) { connection -> ZellijSessions(server, nav, connection) }
    }
}

/** What is asked before a session is changed on the server. */
private sealed interface Ask {
    val session: ZellijSession

    data class End(override val session: ZellijSession) : Ask

    data class Delete(override val session: ZellijSession) : Ask
}

@Composable
private fun ZellijSessions(server: Saved, nav: Nav, connection: Connection) {
    val scope = rememberCoroutineScope()
    var reload by remember { mutableIntStateOf(0) }
    var found by remember { mutableStateOf<ZellijList?>(null) }
    var missing by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    var naming by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var menuFor by remember { mutableStateOf<ZellijSession?>(null) }
    var asking by remember { mutableStateOf<Ask?>(null) }
    var note by remember { mutableStateOf<String?>(null) }
    var working by remember { mutableStateOf(false) }

    LaunchedEffect(connection, reload) {
        try {
            val list = withContext(Dispatchers.IO) { connection.zellijList() }
            found = list
            missing = list == null
            problem = null
        } catch (failed: Exception) {
            problem = failed.message ?: "Couldn’t read Zellij."
        }
    }

    BackHandler(enabled = naming || menuFor != null || asking != null) {
        naming = false
        menuFor = null
        asking = null
    }

    fun start(program: String, name: String, mode: ZellijMode) {
        scope.launch {
            try {
                val command = withContext(Dispatchers.IO) { connection.zellijCommand(program, name, mode) }
                nav.newTerminal(server.id, command, name)
            } catch (failed: Exception) {
                note = failed.message ?: "Couldn’t open “$name”."
            }
        }
    }

    fun endOrDelete(program: String, ask: Ask) {
        working = true
        scope.launch {
            try {
                val outcome: ZellijOutcome = withContext(Dispatchers.IO) {
                    when (ask) {
                        is Ask.End -> connection.zellijEnd(program, ask.session.name)
                        is Ask.Delete -> connection.zellijDelete(program, ask.session.name)
                    }
                }
                note = describe(ask, outcome)
                reload += 1
            } catch (failed: Exception) {
                note = failed.message ?: "Zellij couldn’t do that."
            }
            working = false
        }
    }

    val list = found
    if (list == null) {
        when {
            missing -> Empty(
                "Zellij isn’t on this server",
                "Sessions need Zellij. Install it on the server, then check again.",
                action = { ActionButton("Check again", { reload += 1 }, kind = ButtonKind.Outline) }
            )

            else -> if (problem != null) Notice(problem ?: "Couldn’t read Zellij.", retry = { reload += 1 }) else Loading("Reading Zellij…")
        }
        return
    }
    if (list.tooOld) {
        Notice("Zellij ${list.version} is too old to manage here. Zellij 0.39 or newer works.")
        return
    }

    val taken = list.sessions.map { it.name }
    val trouble = if (naming) nameProblem(newName, taken) else null
    val running = list.sessions.filter { !it.ended }
    val ended = list.sessions.filter { it.ended }

    problem?.let { Notice(it, retry = { reload += 1 }) }
    note?.let { Text(it, style = Type.small, color = colors.mutedForeground) }
    ActionButton(
        "New session",
        {
            newName = freeName(taken)
            naming = true
        },
        Modifier.fillMaxWidth(),
        enabled = !working
    )
    if (list.sessions.isEmpty()) Empty("No sessions yet", "A session keeps running on the server when you leave it.")
    if (running.isNotEmpty()) {
        Group("Running") {
            running.forEachIndexed { index, session ->
                SessionRow(session, divider = index > 0, onOpen = { start(list.program, session.name, ZellijMode.ATTACH) }, onMore = {
                    menuFor =
                        session
                })
            }
        }
    }
    if (ended.isNotEmpty()) {
        Group("Ended, can be brought back") {
            ended.forEachIndexed { index, session ->
                SessionRow(session, divider = index > 0, onOpen = { start(list.program, session.name, ZellijMode.REVIVE) }, onMore = {
                    menuFor =
                        session
                })
            }
        }
    }

    menuFor?.let { session ->
        Sheet(onDismiss = { menuFor = null }) {
            Text(session.name, style = Type.headline, color = colors.foreground)
            ActionButton(
                if (session.ended) "Bring back" else "Attach",
                {
                    menuFor = null
                    start(list.program, session.name, if (session.ended) ZellijMode.REVIVE else ZellijMode.ATTACH)
                },
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Secondary
            )
            ActionButton(
                if (session.ended) "Delete…" else "End session…",
                {
                    menuFor = null
                    asking = if (session.ended) Ask.Delete(session) else Ask.End(session)
                },
                Modifier.fillMaxWidth(),
                kind = ButtonKind.Destructive
            )
            ActionButton("Cancel", { menuFor = null }, Modifier.fillMaxWidth(), kind = ButtonKind.Outline)
        }
    }

    asking?.let { ask ->
        val name = ask.session.name
        if (ask is Ask.End) {
            Confirm(
                title = "End “$name”?",
                detail = "Zellij saves the session, then ends it. It stays in the list, so you can bring it back.",
                action = "End session",
                onDismiss = { asking = null }
            ) {
                asking = null
                endOrDelete(list.program, ask)
            }
        } else {
            Confirm(
                title = "Delete “$name”?",
                detail = "The ended session is removed for good. This can’t be undone.",
                action = "Delete",
                onDismiss = { asking = null }
            ) {
                asking = null
                endOrDelete(list.program, ask)
            }
        }
    }

    if (naming) {
        Sheet(onDismiss = { naming = false }) {
            Text("New session", style = Type.headline, color = colors.foreground)
            Field(newName, { newName = it }, "Name")
            trouble?.let { Text(it, style = Type.small, color = colors.destructive) }
            ActionButton(
                "Start",
                {
                    naming = false
                    start(list.program, newName, ZellijMode.CREATE)
                },
                Modifier.fillMaxWidth(),
                enabled = trouble == null
            )
            ActionButton("Cancel", { naming = false }, Modifier.fillMaxWidth(), kind = ButtonKind.Outline)
        }
    }
}

@Composable
private fun SessionRow(session: ZellijSession, divider: Boolean, onOpen: () -> Unit, onMore: () -> Unit) {
    val usable = !session.name.startsWith("-")
    ListRow(
        title = session.name,
        subtitle = if (usable) statusOf(session) else "Its name can’t be used here.",
        icon = Lucide.SquareTerminal,
        divider = divider,
        onClick = if (usable) onOpen else null,
        trailing = { if (usable) IconAction(Lucide.EllipsisVertical, "More for ${session.name}", onMore) }
    )
}

/** Says the state in words, so that it isn’t shown by colour alone. */
private fun statusOf(session: ZellijSession): String {
    val made = if (session.age.isBlank()) "" else " · created ${session.age} ago"
    val state = when {
        session.ended -> "Ended"
        (session.clients ?: 0u) > 0u -> "Attached"
        else -> "Running"
    }
    return state + made
}

private fun describe(ask: Ask, outcome: ZellijOutcome): String {
    val name = ask.session.name
    return when (outcome) {
        is ZellijOutcome.Done -> when {
            ask is Ask.End && outcome.kept -> "Ended “$name”. You can bring it back below."
            ask is Ask.End -> "Ended “$name”."
            else -> "Deleted “$name”."
        }

        is ZellijOutcome.Gone -> "“$name” has ended already."

        is ZellijOutcome.Running -> "“$name” is running, so it wasn’t deleted. End it first."

        is ZellijOutcome.Unsaved -> "“$name” wasn’t ended, because it couldn’t be saved. ${outcome.reason}"
    }
}

/** Why a new name can’t be used, or null when it can. */
private fun nameProblem(name: String, taken: List<String>): String? = when {
    name.isEmpty() -> "Type a name."
    name.contains('/') -> "A name can’t contain “/”."
    name == "." || name == ".." -> "A name can’t be “.” or “..”."
    name.startsWith("-") -> "A name can’t start with “-”."
    taken.contains(name) -> "There is already a session called “$name”."
    else -> null
}

private fun freeName(taken: List<String>): String {
    var number = 1
    while (taken.contains("session-$number")) number++
    return "session-$number"
}
