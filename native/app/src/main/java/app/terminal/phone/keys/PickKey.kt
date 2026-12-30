package app.terminal.phone.keys

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.RadioButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.terminal.phone.LocalGraph
import app.terminal.phone.settings.rememberTick
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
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
    val tick = rememberTick()
    fun pick(path: String?) {
        tick()
        onPick(path)
    }
    Sheet(onDismiss, "Sign in with") {
        if (keys == null) {
            Skeleton(3)
        } else {
            Group {
                ListRow(
                    "Automatic",
                    "The host’s own key if it is here, then a password",
                    divider = false,
                    onClick = { pick(null) },
                    trailing = { RadioButton(value == null, { pick(null) }) }
                )
                for (key in keys) {
                    ListRow(
                        key.name,
                        key.about,
                        onClick = { pick(key.path) },
                        trailing = { RadioButton(value == key.path, { pick(key.path) }) }
                    )
                }
            }
        }
        ActionButton("Add a key", onAdd, Modifier.fillMaxWidth(), ButtonKind.Secondary, icon = Lucide.Plus)
    }
}
