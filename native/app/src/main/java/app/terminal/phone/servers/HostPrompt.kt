package app.terminal.phone.servers

import androidx.compose.runtime.Composable
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.SearchBar
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Settings2

/** With the margins around it. */
val PROMPT_HEIGHT = 68.dp

/** The line at the foot of Home that finds a host or takes an address, under the thumb and above the keyboard. */
@Composable
fun HostPrompt(query: String, actions: HostsActions) {
    BottomBar {
        SearchBar(query, actions.search, "host or user@host", onGo = actions.go, keyboard = KeyboardType.Uri) {
            IconAction(Lucide.Plus, "Add a host", { actions.add("") })
            IconAction(Lucide.Settings2, "Settings", actions.settings)
        }
    }
}
