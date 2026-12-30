package app.terminal.phone.keys

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.ClipboardPaste
import com.composables.icons.lucide.FileKey
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lock
import com.composables.icons.lucide.Lucide
import uniffi.terminal_core.KeyText

/** What the sheet knows about the key that is being added. */
data class Draft(
    /** Null while there is no key text, or while it is looked at. */
    val seen: KeyText? = null,
    val name: String = "",
    val passphrase: String = "",
    /** Why it couldn't be read or kept. */
    val problem: String? = null,
    /** Why the passphrase didn't open it, said at its field. */
    val wrongPassphrase: String? = null,
    val busy: Boolean = false,
    /** A new key is being named, rather than one of the person's own taken in. */
    val making: Boolean = false
)

class AddKeyActions(
    val dismiss: () -> Unit = {},
    val make: () -> Unit = {},
    val choose: () -> Unit = {},
    val paste: () -> Unit = {},
    /** From naming a new key to the three ways. */
    val back: () -> Unit = {},
    val name: (String) -> Unit = {},
    val passphrase: (String) -> Unit = {},
    val create: () -> Unit = {},
    val add: () -> Unit = {}
)

@Composable
fun AddKeyContent(draft: Draft, actions: AddKeyActions = AddKeyActions()) {
    val title = if (draft.making) "Make a new key" else "Add a key"
    val detail = if (draft.making) {
        "An Ed25519 key that never leaves this phone. Next you put it on your server."
    } else {
        "A key signs you in without a password. It stays on this phone."
    }
    Sheet(actions.dismiss, title, detail) {
        draft.problem?.let { Notice(it) }
        val seen = draft.seen
        when {
            draft.making -> Making(draft, actions)

            seen is KeyText.Ready || seen is KeyText.Locked -> Taken(seen, draft, actions)

            else -> {
                if (seen is KeyText.Wrong) Notice(seen.why)
                Ways(actions)
            }
        }
    }
}

/** The three ways to get a key. */
@Composable
private fun Ways(actions: AddKeyActions) {
    Group {
        ListRow(
            "Make a new key on this phone",
            "Best if you have none. You then add it to your server.",
            Lucide.KeyRound,
            divider = false,
            tile = true,
            onClick = actions.make
        )
        ListRow("Choose file", "A private key saved on this phone", Lucide.FileKey, tile = true, onClick = actions.choose)
        ListRow("Paste", "A private key you copied", Lucide.ClipboardPaste, tile = true, onClick = actions.paste)
    }
}

@Composable
private fun Making(draft: Draft, actions: AddKeyActions) {
    val ready = draft.name.isNotBlank() && !draft.busy
    NameField(draft, actions, onDone = { if (ready) actions.create() })
    ActionButton(
        if (draft.busy) "Making…" else "Make key",
        actions.create,
        Modifier.fillMaxWidth().heightIn(min = 56.dp),
        enabled = ready
    )
    ActionButton("Back", actions.back, Modifier.fillMaxWidth(), ButtonKind.Outline)
}

@Composable
private fun NameField(draft: Draft, actions: AddKeyActions, onDone: (() -> Unit)? = null) {
    Field(draft.name, actions.name, "Name", options = KeyboardOptions(autoCorrectEnabled = false), onDone = onDone)
}

/** A key from a file or the clipboard that can be used. */
@Composable
private fun Taken(seen: KeyText, draft: Draft, actions: AddKeyActions) {
    Verdict(seen)
    NameField(draft, actions)
    val ready = seen is KeyText.Ready || draft.passphrase.isNotEmpty()
    if (seen is KeyText.Locked) {
        Field(
            draft.passphrase,
            actions.passphrase,
            "Passphrase",
            options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password),
            secret = true,
            problem = draft.wrongPassphrase,
            onDone = { if (ready) actions.add() }
        )
        Text(
            "Used to check the key. It isn’t saved here: you’re asked when you connect.",
            style = Type.small,
            color = colors.mutedForeground
        )
    }
    ActionButton(
        if (draft.busy) "Adding…" else "Add key",
        actions.add,
        Modifier.fillMaxWidth().heightIn(min = 56.dp),
        enabled = ready && !draft.busy
    )
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        ActionButton("Choose file", actions.choose, Modifier.weight(1f), ButtonKind.Outline, icon = Lucide.FileKey)
        ActionButton("Paste", actions.paste, Modifier.weight(1f), ButtonKind.Outline, icon = Lucide.ClipboardPaste)
    }
}

/** In plain words, that the key can be used. */
@Composable
private fun Verdict(seen: KeyText) {
    Card {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(
                if (seen is KeyText.Locked) Lucide.Lock else Lucide.CircleCheck,
                null,
                Modifier.size(24.dp),
                tint = if (seen is KeyText.Locked) colors.foreground else colors.success
            )
            Text(
                if (seen is KeyText.Ready) "This ${kindName(seen.kind)} key can be used" else "This key has a passphrase",
                style = Type.heading,
                color = colors.foreground
            )
        }
        if (seen is KeyText.Ready) Text(seen.fingerprint, style = Type.mono, color = colors.mutedForeground)
    }
}
