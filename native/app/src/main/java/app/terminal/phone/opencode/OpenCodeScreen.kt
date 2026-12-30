package app.terminal.phone.opencode

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connected
import app.terminal.phone.files.Markdown
import app.terminal.phone.files.difference
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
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
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Folder
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection

private const val INSTALL = "https://opencode.ai/docs"
private const val ALWAYS = "“Always” is saved by OpenCode for this project, also outside this app."
private const val AROUND = 3
private const val MAX_DIFF_LINES = 400
private const val GAP = '⋯'
private val WORDS = mapOf("allow_once" to "Allow once", "allow_always" to "Always allow", "reject_once" to "Refuse")

/** OpenCode, the coding agent: pick a folder on the server, then talk to the agent that works in it. */
@Composable
fun OpenCodeScreen(server: Saved, nav: Nav) {
    val open = remember(server.id) { OpenCodes.of(server.id) }
    Screen("OpenCode", onBack = nav::back, scroll = false) {
        Connected(server) { connection -> OpenCodeBody(open, connection, server, nav) }
    }
}

@Composable
private fun OpenCodeBody(open: OpenCode, connection: Connection, server: Saved, nav: Nav) {
    LaunchedEffect(connection) {
        if (open.home.isEmpty()) {
            open.home = withContext(Dispatchers.IO) { runCatching { connection.homeFolder() }.getOrDefault("") }
        }
    }
    var changing by remember { mutableStateOf(false) }
    BackHandler(enabled = changing) { changing = false }
    val chat = open.chat
    if (chat == null || changing) {
        FolderChooser(open, connection, server, canCancel = chat != null) { changing = false }
    } else {
        Conversation(open, chat, connection, server, nav) { changing = true }
    }
}

@Composable
private fun FolderChooser(open: OpenCode, connection: Connection, server: Saved, canCancel: Boolean, done: () -> Unit) {
    var folder by remember { mutableStateOf("") }
    LaunchedEffect(open.home) {
        if (folder.isEmpty()) folder = open.home
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("OpenCode works on the files in one folder.", style = Type.body, color = colors.foreground)
        Text(
            "It runs on ${server.title}, over the connection of its tab. It reads, edits and runs commands in that folder.",
            style = Type.small,
            color = colors.mutedForeground
        )
        Field(folder, { folder = it }, "Folder on ${server.title}")
        if (open.home.isEmpty()) Text("Finding the home folder…", style = Type.small, color = colors.mutedForeground)
        ActionButton(
            "Start there",
            {
                open.start(connection, server.title, folder.trim())
                done()
            },
            Modifier.fillMaxWidth(),
            enabled = folder.isNotBlank()
        )
        if (canCancel) ActionButton("Back to the conversation", done, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun Conversation(open: OpenCode, chat: AcpChat, connection: Connection, server: Saved, nav: Nav, changeFolder: () -> Unit) {
    val list = rememberLazyListState()
    val count = chat.items.size + chat.requests.size
    val lastText = (chat.items.lastOrNull() as? MessageItem)?.text?.length ?: 0
    LaunchedEffect(count, lastText) {
        if (count > 0) list.animateScrollToItem(count - 1)
    }
    val asked = chat.items.lastOrNull { it is MessageItem && it.mine }?.id ?: 0
    val firstRequest = chat.requests.firstOrNull()?.id
    val problem = chat.problem
    Column(Modifier.fillMaxSize()) {
        Header(chat, startNew = { chat.newConversation() }, changeFolder = changeFolder)
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            state = list,
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (chat.items.isEmpty() && chat.requests.isEmpty() && !chat.running && chat.phase != Phase.Ended) {
                item { Intro(chat) }
            }
            items(chat.items, key = { it.id }) { item -> ItemView(item, chat, asked) }
            items(chat.requests, key = { it.id }) { request -> RequestView(chat, request, request.id == firstRequest) }
        }
        if (problem != null) {
            Column(Modifier.padding(horizontal = 16.dp)) {
                ProblemView(problem, chat, open, connection, server, nav)
            }
        }
        val status = statusOf(chat)
        if (status !=
            null
        ) {
            Text(status, modifier = Modifier.padding(horizontal = 16.dp), style = Type.small, color = colors.mutedForeground)
        }
        Composer(chat)
    }
}

@Composable
private fun Header(chat: AcpChat, startNew: () -> Unit, changeFolder: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            text = "${atHome(chat.folder, chat.home)} · ${chat.machine}",
            modifier = Modifier.weight(1f),
            style = Type.small,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (chat.items.isNotEmpty() && !chat.running) IconAction(Lucide.Plus, "New conversation", startNew)
        IconAction(Lucide.Folder, "Change folder", changeFolder)
    }
}

/** The empty conversation: what OpenCode does here, and the earlier conversations of this folder. */
@Composable
private fun Intro(chat: AcpChat) {
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (chat.phase == Phase.Starting) {
            Loading("Starting OpenCode")
        } else {
            Text("Ask OpenCode to do something in this folder.", style = Type.heading, color = colors.foreground)
            Text(
                "It reads, edits and runs commands here on your behalf. It asks you first about each change and command.",
                style = Type.small,
                color = colors.mutedForeground
            )
            if (chat.earlier.isNotEmpty()) {
                Text("Earlier in this folder", style = Type.small, color = colors.mutedForeground)
                chat.earlier.take(5).forEach { earlier ->
                    ActionButton(earlier.title, { chat.resume(earlier) }, Modifier.fillMaxWidth(), ButtonKind.Outline)
                }
            }
        }
    }
}

@Composable
private fun ItemView(item: Item, chat: AcpChat, asked: Int) {
    when (item) {
        is MessageItem -> if (item.mine) {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
                Text(
                    text = item.text,
                    modifier = Modifier.clip(
                        RoundedCornerShape(16.dp)
                    ).background(colors.muted).padding(horizontal = 12.dp, vertical = 8.dp),
                    style = Type.body,
                    color = colors.foreground
                )
            }
        } else {
            Column(Modifier.fillMaxWidth()) {
                Markdown(item.text)
            }
        }

        is PlanItem -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            item.entries.forEach { entry ->
                Text(text = "${planMark(entry.status)} ${entry.content}", style = Type.small, color = colors.mutedForeground)
            }
        }

        is NoteItem -> if (item.failed) {
            Notice(item.text)
        } else {
            Text(item.text, style = Type.small, color = colors.mutedForeground)
        }

        is StoppedItem -> Text("Stopped.", style = Type.small, color = colors.mutedForeground)

        is ToolItem -> ToolRow(item, chat, asked)
    }
}

private fun planMark(status: String): String = when (status) {
    "completed" -> "✓"
    "in_progress" -> "→"
    else -> "·"
}

@Composable
private fun ToolRow(tool: ToolItem, chat: AcpChat, asked: Int) {
    var open by remember(tool.id) { mutableStateOf(false) }
    val waiting = chat.requests.any { it is PermissionRequest && it.tool.call == tool.call }
    // Once the turn has ended, nothing of it is still running.
    val over = !chat.running || tool.id < asked
    val words = tool.words(chat.folder, chat.home)
    val state = toolState(tool, waiting, over)
    val command = if (tool.kind == "execute") words.what else ""
    // A diff says what an edit did.
    val output = if (tool.diffs.isNotEmpty() && tool.status != "failed") "" else tool.output
    val more = command.isNotEmpty() || tool.diffs.isNotEmpty() || output.isNotEmpty()
    val counts = remember(tool.diffs) { if (tool.diffs.isEmpty()) "" else tool.countsText() }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled = more) { open = !open },
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = "${words.verb} ${words.what.lineSequence().first()}",
                modifier = Modifier.weight(1f),
                style = Type.small,
                color = colors.mutedForeground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            if (counts.isNotEmpty()) Text(counts, style = Type.mono, color = colors.mutedForeground)
            if (words.outside) Text("outside the project", style = Type.tiny, color = colors.mutedForeground)
            Text(state, style = Type.small, color = colors.mutedForeground)
            if (more) Icon(Lucide.ChevronRight, null, Modifier.size(18.dp), tint = colors.mutedForeground)
        }
        if (open) {
            if (command.isNotEmpty()) MonoBlock(command)
            tool.diffs.forEach { diff -> DiffBlock(diff) }
            if (output.isNotEmpty()) MonoBlock(output)
        }
    }
}

/** What a tool call says about itself, in words: never by colour alone. */
private fun toolState(tool: ToolItem, waiting: Boolean, over: Boolean): String {
    val ended = tool.ended
    return when {
        waiting -> "Waiting for you"
        ended == "refused" && tool.status != "completed" -> if (tool.title == "question") "Not answered" else "You said no"
        ended == "stopped" && tool.status != "completed" -> "Stopped"
        tool.unfinished && over -> "Not finished"
        tool.unfinished -> "Running"
        tool.status == "failed" -> "Failed"
        tool.exit != null && tool.exit != 0 -> "Ended with code ${tool.exit}"
        else -> "Done"
    }
}

@Composable
private fun MonoBlock(text: String) {
    Text(
        text = text,
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.muted).padding(8.dp),
        style = Type.mono,
        color = colors.foreground
    )
}

@Composable
private fun RequestView(chat: AcpChat, request: Request, first: Boolean) {
    when (request) {
        is PermissionRequest -> PermissionView(chat, request, first)
        is QuestionRequest -> QuestionView(chat, request)
    }
}

/** Asks before a tool call runs. Nothing is allowed without the person choosing it. */
@Composable
private fun PermissionView(chat: AcpChat, request: PermissionRequest, first: Boolean) {
    val words = request.tool.words(chat.folder, chat.home)
    val once = request.options.firstOrNull { it.kind == "allow_once" }
    Card(title = if (words.verb == "Run") "Run this command?" else "${words.verb}: allow it?") {
        if (words.outside) Text("Outside the project.", style = Type.small, color = colors.mutedForeground)
        Text(words.what, style = Type.mono, color = colors.foreground)
        request.tool.diffs.forEach { diff -> DiffBlock(diff) }
        request.options.forEach { option ->
            ActionButton(
                label = WORDS[option.kind] ?: option.name,
                onClick = { chat.choose(request.id, option.id) },
                modifier = Modifier.fillMaxWidth(),
                kind = if (first && option == once) ButtonKind.Primary else ButtonKind.Outline
            )
        }
        val always = request.options.any { it.kind == "allow_always" }
        Text(
            text = (if (always) "$ALWAYS " else "") + "Refusing ends this turn.",
            style = Type.small,
            color = colors.mutedForeground
        )
    }
}

/** A question of the agent's, with its form. "Don’t answer" turns it down. */
@Composable
private fun QuestionView(chat: AcpChat, request: QuestionRequest) {
    val answers = remember(request.id) { mutableStateMapOf<String, Any>() }
    val given = answers.filter { (_, value) -> !(value is String && value.isEmpty()) && !(value is List<*> && value.isEmpty()) }
    Card(title = "OpenCode asks") {
        if (request.message.isNotBlank()) Text(request.message, style = Type.small, color = colors.foreground)
        request.fields.forEach { field -> FieldInput(field, answers) }
        ActionButton("Answer", { chat.reply(request.id, given) }, Modifier.fillMaxWidth(), enabled = given.isNotEmpty())
        ActionButton("Don’t answer", { chat.reply(request.id, null) }, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun FieldInput(field: FormField, answers: MutableMap<String, Any>) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(field.detail.ifEmpty { field.title }, style = Type.small, color = colors.foreground)
        for (choice in field.choices) {
            if (field.type == "many") {
                val picked = (answers[field.key] as? List<*>)?.contains(choice.value) == true
                ChoiceRow(choice, picked, checkbox = true) {
                    val now = (answers[field.key] as? List<*>)?.map { it.toString() }.orEmpty()
                    answers[field.key] = if (choice.value in now) now - choice.value else now + choice.value
                }
            } else {
                ChoiceRow(choice, answers[field.key] == choice.value, checkbox = false) {
                    answers[field.key] = choice.value
                    field.custom?.let { answers.remove(it) }
                }
            }
        }
        if (field.type == "yes") {
            val checked = answers[field.key] == true
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(
                    value = checked,
                    role = Role.Checkbox,
                    onValueChange = { answers[field.key] = it }
                ),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Checkbox(checked = checked, onCheckedChange = null)
                Text("Yes", style = Type.small, color = colors.foreground)
            }
        }
        if (field.type == "text" || field.custom != null) {
            val key = field.custom ?: field.key
            Field(
                value = (answers[key] as? String).orEmpty(),
                onChange = { text ->
                    answers[key] = text
                    if (field.custom != null) answers.remove(field.key)
                },
                label = if (field.custom != null) "Or your own answer" else field.title.ifEmpty { "Your answer" }
            )
        }
    }
}

@Composable
private fun ChoiceRow(choice: Choice, selected: Boolean, checkbox: Boolean, onPick: () -> Unit) {
    val pick = if (checkbox) {
        Modifier.toggleable(value = selected, role = Role.Checkbox, onValueChange = { onPick() })
    } else {
        Modifier.selectable(selected = selected, role = Role.RadioButton, onClick = onPick)
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).then(pick),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (checkbox) Checkbox(checked = selected, onCheckedChange = null) else RadioButton(selected = selected, onClick = null)
        Column {
            Text(choice.label, style = Type.small, color = colors.foreground)
            if (choice.detail.isNotEmpty()) Text(choice.detail, style = Type.tiny, color = colors.mutedForeground)
        }
    }
}

/** A problem with a way out: install, log in in a terminal, or try again. */
@Composable
private fun ProblemView(problem: Problem, chat: AcpChat, open: OpenCode, connection: Connection, server: Saved, nav: Nav) {
    val link = LocalUriHandler.current
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.destructiveSoft).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(problem.text, style = Type.small, color = colors.destructive)
        problem.detail?.let { Text(it, style = Type.mono, color = colors.mutedForeground) }
        when (problem.fix) {
            Fix.Install -> ActionButton("How to install", { link.openUri(INSTALL) }, kind = ButtonKind.Outline)

            Fix.Login -> ActionButton(
                "Log in in a new tab",
                { nav.newTerminal(server.id, command(chat.folder, "acp --login"), "OpenCode login") },
                kind = ButtonKind.Outline
            )

            Fix.Again, Fix.Reconnect -> ActionButton("Try again", { open.restart(connection) }, kind = ButtonKind.Outline)

            null -> Unit
        }
    }
}

@Composable
private fun Composer(chat: AcpChat) {
    val model = chat.options.firstOrNull { it.category == "model" || it.id == "model" }
    val effort = chat.options.firstOrNull { it.category == "thought_level" || it.id == "effort" }
    val mode = chat.options.firstOrNull { it !== model && it !== effort && (it.category == "mode" || it.id == "mode") }
    var picking by remember { mutableStateOf<ConfigOption?>(null) }
    val hosted = model != null && model.value.startsWith("opencode/") && model.choices.all { it.value.startsWith("opencode/") }
    Column(
        Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (hosted) {
            Text(
                "This model is hosted by OpenCode. What you send, with your code, leaves your server.",
                style = Type.tiny,
                color = colors.mutedForeground
            )
        }
        Field(chat.draft, { chat.draft = it }, "Tell OpenCode what to do", lines = 3)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            listOfNotNull(model, effort, mode).forEach { option ->
                ActionButton("${option.name}: ${option.value}", { picking = option }, kind = ButtonKind.Outline)
            }
        }
        if (chat.running) {
            ActionButton("Stop", { chat.stop() }, Modifier.fillMaxWidth(), ButtonKind.Outline)
        } else {
            ActionButton(
                "Send",
                { chat.send(chat.draft) },
                Modifier.fillMaxWidth(),
                enabled = chat.draft.isNotBlank() && chat.phase == Phase.Ready
            )
        }
    }
    picking?.let { option -> OptionSheet(chat, option) { picking = null } }
}

@Composable
private fun OptionSheet(chat: AcpChat, option: ConfigOption, onDismiss: () -> Unit) {
    Sheet(onDismiss) {
        Text(option.name, style = Type.headline, color = colors.foreground)
        Group {
            option.choices.forEachIndexed { index, choice ->
                ListRow(
                    title = choice.label,
                    subtitle = if (choice.value == option.value) "Chosen" else null,
                    divider = index > 0,
                    onClick = {
                        if (choice.value != option.value) chat.setOption(option.id, choice.value)
                        onDismiss()
                    }
                )
            }
        }
    }
}

/** The changed lines of a file, with a few lines around each change. */
@Composable
private fun DiffBlock(diff: FileDiff) {
    val lines = remember(diff.before, diff.after) {
        difference(linesOf(diff.before), linesOf(diff.after))?.let { collapsed(it) }
    }
    Column(
        Modifier.fillMaxWidth().clip(
            RoundedCornerShape(8.dp)
        ).background(colors.muted).padding(vertical = 8.dp).horizontalScroll(rememberScrollState())
    ) {
        Text(diff.path, modifier = Modifier.padding(horizontal = 8.dp), style = Type.tiny, color = colors.mutedForeground)
        if (lines == null) {
            Text(
                "These files differ too much to show here.",
                modifier = Modifier.padding(horizontal = 8.dp),
                style = Type.small,
                color = colors.mutedForeground
            )
        } else if (lines.isEmpty()) {
            Text(
                "The text is the same.",
                modifier = Modifier.padding(horizontal = 8.dp),
                style = Type.small,
                color = colors.mutedForeground
            )
        } else {
            lines.forEach { (mark, text) -> DiffLine(mark, text) }
        }
    }
}

@Composable
private fun DiffLine(mark: Char, text: String) {
    if (mark == GAP) {
        Text("⋯", modifier = Modifier.padding(horizontal = 8.dp), style = Type.mono, color = colors.mutedForeground)
        return
    }
    val fill = when (mark) {
        '-' -> colors.destructiveSoft
        '+' -> colors.success.copy(alpha = 0.18f)
        else -> Color.Transparent
    }
    Text(
        text = "$mark $text",
        modifier = Modifier.background(fill).padding(horizontal = 8.dp),
        style = Type.mono,
        color = colors.foreground,
        softWrap = false
    )
}

/** Keeps the changed lines and a few around them, with a gap mark between the parts that are left out. */
private fun collapsed(lines: List<Pair<Char, String>>): List<Pair<Char, String>> {
    val near = BooleanArray(lines.size)
    lines.forEachIndexed { index, line ->
        if (line.first != ' ') {
            for (at in maxOf(0, index - AROUND)..minOf(lines.lastIndex, index + AROUND)) near[at] = true
        }
    }
    val shown = ArrayList<Pair<Char, String>>()
    lines.forEachIndexed { index, line ->
        if (near[index]) {
            shown.add(line)
        } else if (shown.isNotEmpty() && shown.last().first != GAP) {
            shown.add(GAP to "")
        }
    }
    if (shown.isNotEmpty() && shown.last().first == GAP) shown.removeAt(shown.lastIndex)
    return shown.take(MAX_DIFF_LINES)
}

/** What the conversation is doing right now, when it is doing something. */
private fun statusOf(chat: AcpChat): String? {
    val retry = chat.retrying
    return when {
        chat.phase == Phase.Starting -> "Starting OpenCode"
        !chat.running -> null
        chat.requests.isNotEmpty() -> "Waiting for you"
        retry != null -> "Trying the model again: $retry"
        (chat.items.lastOrNull() as? MessageItem)?.mine == false -> "Writing"
        else -> "Working"
    }
}
