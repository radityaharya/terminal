package app.terminal.phone.keys

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.terminal.phone.LocalGraph
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Choices
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.terminal_core.PhoneKey

/** Which key a server is signed in to with. `null` leaves it to the profile. */
@Composable
fun PickKey(value: String?, onDismiss: () -> Unit, onPick: (String?) -> Unit) {
    val graph = LocalGraph.current
    var adding by remember { mutableStateOf(false) }
    var made by remember { mutableStateOf<PhoneKey?>(null) }
    val keys by produceState<List<PhoneKey>?>(null) { this.value = withContext(Dispatchers.IO) { graph.profiles.keys() } }
    val new = made
    when {
        // A new key is no use until the server has it.
        new != null -> InstallKeySheet(new) { onPick(new.path) }

        // With nothing to pick from, adding is the only way on.
        adding || keys?.isEmpty() == true -> AddKey(
            onDismiss = { if (keys.isNullOrEmpty()) onDismiss() else adding = false },
            onAdded = { onPick(it.path) },
            onMade = { made = it }
        )

        else -> PickKeyContent(keys, value, onDismiss, { adding = true }, onPick)
    }
}

@Composable
fun PickKeyContent(keys: List<PhoneKey>?, value: String?, onDismiss: () -> Unit, onAdd: () -> Unit, onPick: (String?) -> Unit) {
    Sheet(onDismiss, "Sign in with", "Automatic tries the host’s own key if it is here, then asks for a password.") {
        if (keys == null) {
            Skeleton(3)
        } else {
            Choices(listOf("" to "Automatic") + keys.map { it.path to it.name }, value.orEmpty()) { onPick(it.ifEmpty { null }) }
        }
        ActionButton("Add a key", onAdd, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
