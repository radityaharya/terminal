package app.terminal.phone.ai

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connected
import app.terminal.phone.servers.Saved
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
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
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Settings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection

/** Chat with an OpenAI-compatible model that can run commands on this server, each one allowed first. */
@Composable
fun AiScreen(server: Saved, nav: Nav) {
    val context = LocalContext.current.applicationContext
    remember(context) { AiStore.load(context) }
    var settings by remember { mutableStateOf(false) }
    BackHandler(enabled = settings) { settings = false }
    Screen("AI", onBack = nav::back, actions = {
        IconAction(Lucide.Settings, "AI settings", onClick = { settings = true })
    }, scroll = false) {
        Connected(server) { connection -> Chat(server, connection, openSettings = { settings = true }) }
    }
    if (settings) AiSettings { settings = false }
}

@Composable
private fun Chat(server: Saved, connection: Connection, openSettings: () -> Unit) {
    val chat = AiChats.of(server.id)
    val listState = rememberLazyListState()
    LaunchedEffect(chat.entries.size, chat.revision) {
        if (chat.entries.isNotEmpty()) listState.animateScrollToItem(chat.entries.lastIndex)
    }
    Column(Modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.weight(1f).fillMaxWidth(),
            state = listState,
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (chat.entries.isEmpty()) {
                item {
                    if (AiStore.url.isBlank() || AiStore.model.isBlank()) {
                        Empty(
                            "No model server yet",
                            "Any server with an OpenAI-compatible API works. Nothing is sent before you ask something."
                        ) {
                            ActionButton("Set up a server", openSettings)
                        }
                    } else {
                        Empty(
                            "Ask about this server",
                            "It can run commands here, but only the ones you allow. Each command is shown before it runs."
                        )
                    }
                }
            }
            items(chat.entries) { entry -> EntryView(entry, chat) }
        }
        Column(
            Modifier.fillMaxWidth().navigationBarsPadding().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            val waiting = chat.entries.any { it is Command && it.state == Step.Waiting }
            if (chat.running) {
                Text(
                    text = if (waiting) "Waiting for your answer to a command." else "Working…",
                    style = Type.small,
                    color = colors.mutedForeground
                )
            }
            Field(chat.draft, { chat.draft = it }, "Ask about this server")
            if (chat.running) {
                ActionButton("Stop", chat::stop, Modifier.fillMaxWidth(), ButtonKind.Outline)
            } else {
                ActionButton("Send", { chat.send(server.title, connection) }, Modifier.fillMaxWidth(), enabled = chat.draft.isNotBlank())
            }
        }
    }
}

@Composable
private fun EntryView(entry: Entry, chat: AiChat) {
    when (entry) {
        is Said -> Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
            Text(
                text = entry.text,
                modifier = Modifier.clip(RoundedCornerShape(16.dp)).background(colors.muted).padding(12.dp, 8.dp),
                style = Type.body,
                color = colors.foreground
            )
        }

        is Replied -> Text(text = entry.text, modifier = Modifier.fillMaxWidth(), style = Type.body, color = colors.foreground)

        is Problem -> Notice(entry.text)

        is StoppedNote -> Text(text = "Stopped.", style = Type.small, color = colors.mutedForeground)

        is Command -> CommandCard(entry, chat)
    }
}

@Composable
private fun CommandCard(step: Command, chat: AiChat) {
    Card(title = if (step.state == Step.Waiting) "Allow this command?" else "Command") {
        Text(text = step.command, style = Type.mono, color = colors.foreground)
        when (step.state) {
            Step.Waiting -> {
                Text(text = "Nothing runs until you allow it.", style = Type.small, color = colors.mutedForeground)
                ActionButton("Allow", { chat.decide(step, true) }, Modifier.fillMaxWidth())
                ActionButton("Refuse", { chat.decide(step, false) }, Modifier.fillMaxWidth(), ButtonKind.Outline)
            }

            Step.Running -> Text(text = "Running…", style = Type.small, color = colors.mutedForeground)

            Step.Done -> {
                Text(text = "Finished with exit code ${step.code ?: "none"}.", style = Type.small, color = colors.mutedForeground)
                CommandOutput(step.output)
            }

            Step.Refused -> Text(text = "Refused. Nothing ran.", style = Type.small, color = colors.mutedForeground)

            Step.Stopped -> Text(text = "Stopped before it ran.", style = Type.small, color = colors.mutedForeground)

            Step.Interrupted -> Text(
                text = "Stopped while it ran. It may still be running on the server.",
                style = Type.small,
                color = colors.mutedForeground
            )

            Step.TimedOut -> Text(
                text = "No answer within 60 seconds. It may still be running on the server.",
                style = Type.small,
                color = colors.mutedForeground
            )

            Step.Failed -> {
                Text(text = "Couldn’t run it.", style = Type.small, color = colors.destructive)
                CommandOutput(step.output)
            }
        }
    }
}

@Composable
private fun CommandOutput(output: String) {
    if (output.isEmpty()) return
    Text(
        text = output,
        modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted).padding(12.dp),
        style = Type.mono,
        color = colors.foreground
    )
}

/** The server address, the model (typed or picked from the server’s list), and the key. */
@Composable
private fun AiSettings(onDismiss: () -> Unit) {
    var address by remember { mutableStateOf(AiStore.url) }
    var model by remember { mutableStateOf(AiStore.model) }
    var typedKey by remember { mutableStateOf("") }
    var listed by remember { mutableStateOf<List<String>?>(null) }
    var loading by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Sheet(onDismiss) {
        Text(text = "AI settings", style = Type.headline, color = colors.foreground)
        Field(address, { address = it }, "Server address, up to /v1", options = KeyboardOptions(keyboardType = KeyboardType.Uri))
        Field(model, { model = it }, "Model")
        Field(
            typedKey,
            { typedKey = it },
            if (AiStore.keySaved) "New API key (one is saved)" else "API key (optional)",
            options = KeyboardOptions(keyboardType = KeyboardType.Password)
        )
        Text(
            text = "The key is kept encrypted on this phone. It is sent only to the address above, and only over https, or to this device.",
            style = Type.small,
            color = colors.mutedForeground
        )
        problem?.let { Notice(it) }
        ActionButton("Load models", {
            val checked = AiApi.problem(address)
            if (checked != null) {
                problem = checked
                return@ActionButton
            }
            problem = null
            listed = null
            loading = true
            val typed = typedKey.trim()
            val base = AiApi.base(address)
            scope.launch {
                try {
                    listed = withContext(Dispatchers.IO) {
                        AiApi.models(AiConfig(base, model, typed.ifEmpty { AiStore.savedKey() }))
                    }
                } catch (e: AiFailure) {
                    problem = e.message
                } catch (e: Exception) {
                    problem = "Can’t reach the server. Check the address and your connection."
                } finally {
                    loading = false
                }
            }
        }, Modifier.fillMaxWidth(), ButtonKind.Secondary)
        if (loading) Loading("Loading models…")
        listed?.let { names ->
            if (names.isEmpty()) {
                Empty("No models listed", "Type the model’s name above.")
            } else {
                Group("Models") {
                    names.take(100).forEachIndexed { index, name ->
                        ListRow(
                            title = name,
                            subtitle = if (name == model) "Chosen" else null,
                            divider = index > 0,
                            onClick = { model = name }
                        )
                    }
                }
            }
        }
        ActionButton("Save", {
            val checked = AiApi.problem(address)
            if (checked != null) {
                problem = checked
            } else if (model.isBlank()) {
                problem = "Choose a model, or type its name."
            } else if (typedKey.isNotBlank() && !AiStore.saveKey(typedKey)) {
                problem = "This phone couldn’t keep the key safely."
            } else {
                AiStore.saveServer(address, model)
                onDismiss()
            }
        }, Modifier.fillMaxWidth())
        if (AiStore.keySaved) {
            ActionButton("Remove saved key", { AiStore.removeKey() }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
        }
        ActionButton("Cancel", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
