package app.terminal.phone.sync

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import kotlinx.coroutines.launch

@Composable
internal fun OldPassphrase(busy: Boolean, wrong: String?, actions: SetupActions) {
    var passphrase by remember { mutableStateOf("") }
    val go = { if (!busy && passphrase.isNotEmpty()) actions.unlock(passphrase) }
    Text(
        "This bucket already has synced data. Enter the passphrase you chose on your first device.",
        style = Type.body,
        color = colors.mutedForeground
    )
    Field(
        passphrase,
        {
            passphrase = it
            actions.retyped()
        },
        "Passphrase",
        options = secretly,
        secret = true,
        problem = wrong,
        onDone = go
    )
    ActionButton(
        if (busy) "Unlocking…" else "Continue",
        go,
        Modifier.fillMaxWidth(),
        enabled = !busy && passphrase.isNotEmpty()
    )
}

@Composable
internal fun NewPassphrase(busy: Boolean, actions: SetupActions) {
    var passphrase by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var made by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val good = passphrase.length >= SHORTEST_PASSPHRASE && passphrase == again
    Text(
        "Choose a passphrase. Your other devices need it to join, and nobody can recover it.",
        style = Type.body,
        color = colors.mutedForeground
    )
    val shown = made
    if (shown != null) {
        Card("Write this down") { Text(shown, style = Type.headline, color = colors.foreground) }
    } else {
        Field(
            passphrase,
            { passphrase = it },
            "New passphrase",
            options = secretly,
            secret = true,
            problem = if (passphrase.isNotEmpty() && passphrase.length < SHORTEST_PASSPHRASE) {
                "${SHORTEST_PASSPHRASE - passphrase.length} more characters"
            } else {
                null
            }
        )
    }
    Field(
        again,
        { again = it },
        "The same passphrase again",
        options = secretly,
        secret = true,
        problem = if (again.isNotEmpty() && !passphrase.startsWith(again)) "These don’t match yet." else null,
        onDone = { if (good && !busy) actions.unlock(passphrase) }
    )
    ActionButton(
        if (busy) "Working…" else "Continue",
        { actions.unlock(passphrase) },
        Modifier.fillMaxWidth(),
        enabled = !busy && good
    )
    ActionButton(
        if (shown == null) "Make one for me" else "Type my own",
        {
            again = ""
            if (shown == null) {
                scope.launch {
                    passphrase = actions.makePassphrase()
                    made = passphrase
                }
            } else {
                passphrase = ""
                made = null
            }
        },
        Modifier.fillMaxWidth(),
        ButtonKind.Outline,
        enabled = !busy
    )
}
