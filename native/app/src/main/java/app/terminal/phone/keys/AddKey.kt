package app.terminal.phone.keys

import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.LocalGraph
import app.terminal.phone.files.readUpTo
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.ClipboardPaste
import com.composables.icons.lucide.FileKey
import com.composables.icons.lucide.Lock
import com.composables.icons.lucide.Lucide
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.KeyText
import uniffi.terminal_core.PhoneKey

// No key is near this long, and a wrong pick may be a film.
private const val LARGEST_FILE = 64 * 1024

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
    val busy: Boolean = false
)

/**
 * Takes a private key from a file or the clipboard and says at once whether it can be used.
 * The key's text lives only as long as this sheet: not in saved state, not in a view model.
 */
@Composable
fun AddKey(onDismiss: () -> Unit, onAdded: (PhoneKey) -> Unit) {
    val graph = LocalGraph.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf("") }
    var draft by remember { mutableStateOf(Draft()) }
    var looking by remember { mutableStateOf<Job?>(null) }

    // Looked at here rather than in an effect on the text, which the same text taken twice wouldn't run again.
    fun take(new: String, name: String) {
        looking?.cancel()
        text = new
        draft = Draft(name = name, problem = if (new.isBlank()) "There’s nothing to paste. Copy the private key first." else null)
        if (new.isBlank()) return
        looking = scope.launch {
            val seen = withContext(Dispatchers.IO) { graph.profiles.lookAtKey(new, null) }
            draft = draft.copy(seen = seen)
        }
    }

    fun refuse(why: String) {
        looking?.cancel()
        text = ""
        draft = Draft(problem = why)
    }

    fun add() {
        if (draft.busy) return
        draft = draft.copy(busy = true, problem = null, wrongPassphrase = null)
        scope.launch {
            try {
                val locked = draft.seen is KeyText.Locked
                val opened = if (locked) withContext(Dispatchers.IO) { graph.profiles.lookAtKey(text, draft.passphrase) } else null
                if (opened is KeyText.Wrong) {
                    draft = draft.copy(busy = false, wrongPassphrase = opened.why)
                } else {
                    onAdded(withContext(Dispatchers.IO) { graph.profiles.addKey(draft.name, text, draft.passphrase) })
                }
            } catch (failed: CoreException) {
                draft = draft.copy(busy = false, problem = failed.message)
            }
        }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            try {
                val picked = withContext(Dispatchers.IO) { read(context, uri) }
                if (picked == null) refuse("That file is too large to be a key.") else take(picked.first, picked.second)
            } catch (failed: IOException) {
                refuse("That file couldn’t be read. Choose it again.")
            } catch (denied: SecurityException) {
                refuse("Android didn’t let the app read that file.")
            }
        }
    }
    AddKeyContent(
        draft,
        onDismiss = onDismiss,
        onChoose = { pick.launch(arrayOf("*/*")) },
        onPaste = {
            val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
            take(clip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty(), "phone-key")
        },
        onName = { draft = draft.copy(name = it) },
        onPassphrase = { draft = draft.copy(passphrase = it, wrongPassphrase = null) },
        onAdd = ::add
    )
}

@Composable
fun AddKeyContent(
    draft: Draft,
    onDismiss: () -> Unit,
    onChoose: () -> Unit,
    onPaste: () -> Unit,
    onName: (String) -> Unit,
    onPassphrase: (String) -> Unit,
    onAdd: () -> Unit
) {
    val seen = draft.seen
    val usable = seen is KeyText.Ready || seen is KeyText.Locked
    Sheet(onDismiss, "Add a key", "The private key you sign in with. It stays on this phone.") {
        draft.problem?.let { Notice(it) }
        if (seen is KeyText.Wrong) Notice(seen.why)
        if (usable) {
            Verdict(seen)
            Field(draft.name, onName, "Name", options = KeyboardOptions(autoCorrectEnabled = false))
            val ready = seen is KeyText.Ready || draft.passphrase.isNotEmpty()
            if (seen is KeyText.Locked) {
                Field(
                    draft.passphrase,
                    onPassphrase,
                    "Passphrase",
                    options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password),
                    secret = true,
                    problem = draft.wrongPassphrase,
                    onDone = { if (ready) onAdd() }
                )
                Text(
                    "Used to check the key. It isn’t saved here: you’re asked when you connect.",
                    style = Type.small,
                    color = colors.mutedForeground
                )
            }
            ActionButton(
                if (draft.busy) "Adding…" else "Add key",
                onAdd,
                Modifier.fillMaxWidth().heightIn(min = 56.dp),
                enabled = ready && !draft.busy
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val kind = if (usable) ButtonKind.Outline else ButtonKind.Primary
            ActionButton("Choose file", onChoose, Modifier.weight(1f).heightIn(min = 56.dp), kind, icon = Lucide.FileKey)
            ActionButton(
                "Paste",
                onPaste,
                Modifier.weight(1f).heightIn(min = 56.dp),
                if (usable) ButtonKind.Outline else ButtonKind.Secondary,
                icon = Lucide.ClipboardPaste
            )
        }
    }
}

/** In plain words, that the key can be used. */
@Composable
private fun Verdict(seen: KeyText?) {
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

/** The text of a picked file, and the name it suggests for the key. Null when it is too large to be one. */
private fun read(context: Context, uri: Uri): Pair<String, String>? {
    val called = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }
    val stream = context.contentResolver.openInputStream(uri) ?: throw IOException()
    val bytes = stream.use { it.readUpTo(LARGEST_FILE) } ?: return null
    val name = listOf(".txt", ".pem", ".key", ".ppk").fold(called ?: "phone-key") { name, end -> name.removeSuffix(end) }
    return String(bytes) to name
}
