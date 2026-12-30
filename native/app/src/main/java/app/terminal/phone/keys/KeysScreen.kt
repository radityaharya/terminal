package app.terminal.phone.keys

import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Toasts
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2

/** The private keys on this phone. */
@Composable
fun KeysScreen(nav: Nav) {
    val graph = LocalGraph.current
    val model = graphViewModel { KeysViewModel(it) }
    val state by model.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var adding by remember { mutableStateOf(false) }
    var shown by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by rememberSaveable { mutableStateOf<String?>(null) }
    // What is in the clipboard from this sheet, so that the button can say so.
    var copied by remember(shown) { mutableStateOf<Copied?>(null) }
    LaunchedEffect(Unit) { model.refresh() }
    KeysContent(
        state,
        onBack = nav::back,
        onAdd = { adding = true },
        onOpen = { shown = it.key.path },
        onSync = nav::sync,
        onRetry = model::retry,
        onSave = model::save
    )
    if (adding) {
        AddKey({ adding = false }) {
            adding = false
            Toasts.show("Added ${it.name}")
            model.refresh()
        }
    }
    state.keys?.firstOrNull { it.key.path == shown }?.let { item ->
        KeyDetail(
            item,
            copied,
            KeyActions(
                dismiss = { shown = null },
                copyPublic = {
                    graph.copy(item.key.publicLine)
                    copied = Copied.PublicKey
                },
                copyCommand = {
                    graph.copy(installCommand(item.key.publicLine))
                    copied = Copied.Command
                },
                share = {
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, item.key.publicLine)
                    context.startActivity(Intent.createChooser(send, "Share the public key"))
                },
                delete = {
                    shown = null
                    deleting = item.key.path
                }
            )
        )
    }
    state.keys?.firstOrNull { it.key.path == deleting }?.let { item ->
        val used = when (item.usedBy.size) {
            0 -> ""
            1 -> " ${item.usedBy.single()} signs in with it."
            else -> " ${item.usedBy.size} hosts sign in with it."
        }
        Confirm(
            "Delete ${item.key.name}?",
            "The private key is removed from this phone for good.$used",
            "Delete",
            { deleting = null },
            icon = Lucide.Trash2
        ) { model.delete(item.key) }
    }
}
