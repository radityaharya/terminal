package app.terminal.phone.connection

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

/** What a login asks: whether to trust a new server, a password, a passphrase or a code. */
@Composable
fun LoginSheet(prompt: Prompt) {
    if (prompt.kind == Prompt.Kind.Trust) Trust(prompt) else Secret(prompt)
}

private val HOST_KEY = Regex("""Its (\S+) key is (SHA256:\S+?)\.?\s""")

@Composable
private fun Trust(prompt: Prompt) {
    val key = HOST_KEY.find(prompt.text)
    val host = prompt.text.lineSequence().first().trim()
    Sheet(prompt::giveUp, "Connect for the first time?", host) {
        if (key != null) {
            Card {
                Text("Fingerprint of its ${key.groupValues[1]} key", style = Type.small, color = colors.mutedForeground)
                SelectionContainer { Text(key.groupValues[2], style = Type.mono, color = colors.foreground) }
            }
            Text(
                "If you can, compare it with what the server shows. You are only asked once.",
                style = Type.small,
                color = colors.mutedForeground
            )
        }
        Buttons("Trust it", { prompt.answer("yes") }, prompt::giveUp)
    }
}

@Composable
private fun Secret(prompt: Prompt) {
    var text by remember(prompt) { mutableStateOf("") }
    var keep by remember(prompt) { mutableStateOf(true) }
    val focus = remember(prompt) { FocusRequester() }
    val hidden = prompt.kind != Prompt.Kind.Other
    val send = { prompt.answer(text, remember = keep && prompt.canRemember) }
    LaunchedEffect(prompt) { focus.requestFocus() }
    val title = when (prompt.kind) {
        Prompt.Kind.Passphrase -> "Unlock key"
        else -> "Sign in"
    }
    val label = when (prompt.kind) {
        Prompt.Kind.Password -> "Password"
        Prompt.Kind.Passphrase -> "Passphrase"
        else -> "Answer"
    }
    Sheet(prompt::giveUp, title, prompt.text.removeSuffix(":").replace(Regex("['’]s password$"), "")) {
        Field(
            text,
            { text = it },
            label,
            Modifier.focusRequester(focus),
            options = KeyboardOptions(
                autoCorrectEnabled = false,
                keyboardType = if (hidden) KeyboardType.Password else KeyboardType.Text,
                imeAction = ImeAction.Go
            ),
            secret = hidden,
            problem = prompt.problem.takeIf { text.isEmpty() },
            onDone = send
        )
        if (prompt.canRemember) {
            Row(
                Modifier.fillMaxWidth().clickable { keep = !keep }.heightIn(min = 48.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Remember on this phone", Modifier.weight(1f), style = Type.body, color = colors.foreground)
                Switch(keep, { keep = it })
            }
        }
        Buttons("Log in", send, prompt::giveUp)
    }
}

@Composable
private fun Buttons(action: String, onAction: () -> Unit, onCancel: () -> Unit) {
    Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ActionButton("Cancel", onCancel, Modifier.weight(1f), ButtonKind.Outline)
        ActionButton(action, onAction, Modifier.weight(1f))
    }
}
