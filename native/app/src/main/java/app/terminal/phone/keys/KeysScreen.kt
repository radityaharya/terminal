package app.terminal.phone.keys

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
    var adding by remember { mutableStateOf(false) }
    var shown by rememberSaveable { mutableStateOf<String?>(null) }
    var deleting by rememberSaveable { mutableStateOf<String?>(null) }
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
        AddKey(
            onDismiss = { adding = false },
            onAdded = {
                adding = false
                Toasts.show("Added ${it.name}")
                model.refresh()
            },
            // A new key is no use until a server has it, so its details open.
            onMade = {
                adding = false
                shown = it.path
                model.refresh()
            }
        )
    }
    state.keys?.firstOrNull { it.key.path == shown }?.let { item ->
        KeyDetail(
            item,
            KeyActions(
                dismiss = { shown = null },
                copy = graph::copy,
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
