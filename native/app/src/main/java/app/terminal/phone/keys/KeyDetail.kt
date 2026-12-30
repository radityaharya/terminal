package app.terminal.phone.keys

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.Trash2

class KeyActions(val dismiss: () -> Unit = {}, val copy: (String) -> Unit = {}, val delete: () -> Unit = {})

@Composable
fun KeyDetail(item: KeyItem, actions: KeyActions) {
    val key = item.key
    Sheet(actions.dismiss, key.name, key.about) {
        InstallKey(key, actions.copy)
        Section("Hosts")
        if (item.usedBy.isEmpty()) {
            Text("No host has this key picked.", style = Type.small, color = colors.mutedForeground)
        } else {
            Group {
                item.usedBy.forEachIndexed { index, server -> ListRow(server, icon = Lucide.Server, divider = index > 0) }
            }
        }
        Section("Fingerprint")
        SelectionContainer { Code(key.fingerprint) }
        ActionButton("Delete from this phone", actions.delete, Modifier.fillMaxWidth(), ButtonKind.Destructive, icon = Lucide.Trash2)
    }
}
