package app.terminal.phone.keys

import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import app.terminal.phone.LocalGraph
import app.terminal.phone.files.readUpTo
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

private const val NEW_NAME = "phone-key"

/**
 * Makes a new key, or takes a private one from a file or the clipboard and says at once whether it
 * can be used. A key's text lives only as long as this sheet: not in saved state, not in a view
 * model. A key made here goes to `onMade`, as it still has to be put on a server.
 */
@Composable
fun AddKey(onDismiss: () -> Unit, onAdded: (PhoneKey) -> Unit, onMade: (PhoneKey) -> Unit = onAdded) {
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

    fun create() {
        if (draft.busy) return
        draft = draft.copy(busy = true, problem = null)
        scope.launch {
            try {
                onMade(withContext(Dispatchers.IO) { graph.profiles.makeKey(draft.name.trim()) })
            } catch (failed: CoreException) {
                draft = draft.copy(busy = false, problem = failed.message)
            }
        }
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
        AddKeyActions(
            dismiss = onDismiss,
            make = {
                looking?.cancel()
                text = ""
                draft = Draft(name = NEW_NAME, making = true)
            },
            choose = { pick.launch(arrayOf("*/*")) },
            paste = {
                val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
                take(clip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty(), NEW_NAME)
            },
            back = { draft = Draft() },
            name = { draft = draft.copy(name = it) },
            passphrase = { draft = draft.copy(passphrase = it, wrongPassphrase = null) },
            create = ::create,
            add = ::add
        )
    )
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
