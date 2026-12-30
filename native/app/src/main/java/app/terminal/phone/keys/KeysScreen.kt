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
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.sync.SyncState
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ClipboardPaste
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.FileKey
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.RefreshCw
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import uniffi.terminal_core.KeyText
import uniffi.terminal_core.PhoneKey

/** `ssh-ed25519` as people call it. */
fun kindName(kind: String) = when {
    kind == "ssh-ed25519" -> "Ed25519"
    kind == "ssh-rsa" -> "RSA"
    kind.startsWith("ecdsa-sha2-nistp") -> "ECDSA P-" + kind.removePrefix("ecdsa-sha2-nistp")
    else -> kind
}

private val PhoneKey.about get() = kindName(kind) + if (encrypted) " · asks for its passphrase" else ""

/** The private keys on this phone. */
@Composable
fun KeysScreen(nav: Nav) {
    val graph = LocalGraph.current
    var keys by remember { mutableStateOf(graph.profiles.keys()) }
    var adding by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf<PhoneKey?>(null) }
    var deleting by remember { mutableStateOf<PhoneKey?>(null) }
    val refresh = { keys = graph.profiles.keys() }
    Screen("SSH keys", onBack = nav::back, actions = { if (keys.isNotEmpty()) IconAction(Lucide.Plus, "Add a key", { adding = true }) }) {
        if (keys.isEmpty()) {
            Empty("No keys yet", "Add the private key you log in with. It stays on this phone.") {
                ActionButton("Add a key", { adding = true }, icon = Lucide.Plus)
            }
        } else {
            Group {
                keys.forEachIndexed { index, key ->
                    ListRow(key.name, key.about, Lucide.KeyRound, divider = index > 0, tile = true, onClick = {
                        shown =
                            key
                    })
                }
            }
        }
        FromSync(keys, nav, refresh)
    }
    if (adding) {
        AddKey({ adding = false }) {
            adding = false
            refresh()
        }
    }
    shown?.let { key ->
        Sheet({ shown = null }, key.name, key.about) {
            Text("Public key", style = Type.label, color = colors.mutedForeground)
            Text(key.publicLine, style = Type.mono, color = colors.foreground)
            Text("This line belongs in ~/.ssh/authorized_keys on the server.", style = Type.small, color = colors.mutedForeground)
            ActionButton("Copy public key", {
                graph.copy(key.publicLine)
                shown = null
            }, Modifier.fillMaxWidth(), icon = Lucide.Copy)
            Text(key.fingerprint, style = Type.mono, color = colors.mutedForeground)
            ActionButton("Delete from this phone", {
                shown = null
                deleting = key
            }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
        }
    }
    deleting?.let { key ->
        val users = graph.servers.all.filter { graph.profiles.serverKey(it.id) == key.path }
        val used = if (users.isEmpty()) "" else " " + users.joinToString { it.title } + " logs in with it."
        Confirm("Delete ${key.name}?", "The private key is gone from this phone for good.$used", "Delete", { deleting = null }) {
            runCatching { graph.profiles.removeKey(key.path) }
            users.forEach { graph.connections.forget(it.id) }
            refresh()
        }
    }
}

/** Keys another device put in the bucket, or the way to turn that on. */
@Composable
private fun FromSync(here: List<PhoneKey>, nav: Nav, onSaved: () -> Unit) {
    val graph = LocalGraph.current
    if (!graph.sync.status.optBoolean("on")) return
    if (!graph.sync.status.optBoolean("keys")) {
        Group("From sync") {
            ListRow(
                "Bring keys from your computer",
                "Key sync is off on this phone",
                Lucide.RefreshCw,
                divider = false,
                onClick = nav::sync
            )
        }
        return
    }
    val scope = rememberCoroutineScope()
    var there by remember { mutableStateOf<JSONArray?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        runCatching { withContext(Dispatchers.IO) { JSONArray(graph.profiles.syncBucketKeys()) } }
            .onSuccess { there = it }.onFailure { error = SyncState.words(it) }
    }
    error?.let { Notice(it) }
    val new = there?.let { all -> (0 until all.length()).map { all.getJSONObject(it) } }.orEmpty().filter { key ->
        here.none {
            it.fingerprint ==
                key.getString("fingerprint")
        }
    }
    if (new.isNotEmpty()) {
        Group("From sync") {
            new.forEachIndexed { index, key ->
                ListRow(
                    key.getString("name").ifEmpty {
                        key.getString("fingerprint")
                    },
                    "${kindName(key.getString("kind"))} · tap to save on this phone",
                    Lucide.RefreshCw,
                    divider =
                        index > 0,
                    onClick = {
                        scope.launch {
                            runCatching { withContext(Dispatchers.IO) { graph.profiles.syncSaveKey(key.getString("fingerprint")) } }
                                .onSuccess { onSaved() }.onFailure { error = SyncState.words(it) }
                        }
                    }
                )
            }
        }
    }
}

/** Takes a private key from a file or the clipboard and says at once whether it can be used. */
@Composable
fun AddKey(onDismiss: () -> Unit, onAdded: (PhoneKey) -> Unit) {
    val graph = LocalGraph.current
    val context = LocalContext.current
    // Not saveable: a private key has no business in the state Android writes out.
    var text by remember { mutableStateOf("") }
    var name by remember { mutableStateOf("") }
    var passphrase by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val seen = remember(text) { if (text.isBlank()) null else graph.profiles.lookAtKey(text, null) }
    fun take(new: String, called: String) {
        error = null
        passphrase = ""
        text = new
        name = called
        if (new.isBlank()) error = "There is nothing there to paste."
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri !=
            null
        ) {
            runCatching { read(context, uri) }.onSuccess { (new, called) -> take(new, called) }.onFailure {
                error =
                    "That file couldn’t be read."
            }
        }
    }
    Sheet(onDismiss, "Add a key", "The private key you log in with. It stays on this phone.") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val kind = if (seen == null) ButtonKind.Primary else ButtonKind.Secondary
            ActionButton("Choose file", { pick.launch(arrayOf("*/*")) }, Modifier.weight(1f), kind, icon = Lucide.FileKey)
            ActionButton("Paste", {
                val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
                take(clip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty(), "phone-key")
            }, Modifier.weight(1f), ButtonKind.Secondary, icon = Lucide.ClipboardPaste)
        }
        (error ?: (seen as? KeyText.Wrong)?.why)?.let { Notice(it) }
        if (seen is KeyText.Ready || seen is KeyText.Locked) {
            Card {
                Text(
                    if (seen is KeyText.Ready) kindName(seen.kind) + " key" else "Key with a passphrase",
                    style = Type.heading,
                    color = colors.foreground
                )
                if (seen is KeyText.Ready) Text(seen.fingerprint, style = Type.mono, color = colors.mutedForeground)
            }
            Field(name, { name = it }, "Name", options = KeyboardOptions(autoCorrectEnabled = false))
            if (seen is KeyText.Locked) {
                Field(passphrase, {
                    passphrase = it
                }, "Passphrase", options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password), secret = true)
                Text("Only checks the key. It is asked for again when you connect.", style = Type.small, color = colors.mutedForeground)
            }
            ActionButton("Add key", {
                runCatching { graph.profiles.addKey(name, text, passphrase) }.onSuccess(onAdded).onFailure { error = it.message }
            }, Modifier.fillMaxWidth(), enabled = seen is KeyText.Ready || passphrase.isNotEmpty())
        }
    }
}

private fun read(context: Context, uri: Uri): Pair<String, String> {
    val called = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }
    // No key is near this long; a wrong pick may be a film.
    val bytes = ByteArray(64 shl 10)
    var size = 0
    context.contentResolver.openInputStream(uri)!!.use { file ->
        while (size < bytes.size) {
            val more = file.read(bytes, size, bytes.size - size)
            if (more < 0) break
            size += more
        }
    }
    return String(bytes, 0, size) to
        (called ?: "phone-key").removeSuffix(".txt").removeSuffix(".pem").removeSuffix(".key").removeSuffix(".ppk")
}

/** Which key a server is logged in to with. `null` leaves it to the profile. */
@Composable
fun PickKey(value: String?, onDismiss: () -> Unit, onPick: (String?) -> Unit) {
    val graph = LocalGraph.current
    var adding by remember { mutableStateOf(false) }
    val keys = remember { graph.profiles.keys() }
    if (adding) {
        AddKey({ adding = false }) { onPick(it.path) }
        return
    }
    Sheet(onDismiss, "Sign in with") {
        Group {
            ListRow("Automatic", "The server’s own key if it is here, then a password", divider = false, onClick = {
                onPick(null)
            }, trailing = { RadioButton(value == null, { onPick(null) }) })
            for (key in keys) {
                ListRow(key.name, key.about, onClick = {
                    onPick(key.path)
                }, trailing = { RadioButton(value == key.path, { onPick(key.path) }) })
            }
        }
        ActionButton("Add a key", { adding = true }, Modifier.fillMaxWidth(), ButtonKind.Secondary, icon = Lucide.Plus)
    }
}
