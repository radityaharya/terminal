package app.terminal.phone.keys

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Fact
import app.terminal.phone.ui.Sheet

class KeyActions(val dismiss: () -> Unit = {}, val copy: (String) -> Unit = {}, val delete: () -> Unit = {})

@Composable
fun KeyDetail(item: KeyItem, actions: KeyActions) {
    val key = item.key
    Sheet(actions.dismiss, key.name, key.about) {
        InstallKey(key, actions.copy)
        Column {
            Fact("Hosts", item.usedBy.joinToString("\n").ifEmpty { "Not picked for any" })
            SelectionContainer { Fact("Fingerprint", key.fingerprint) }
        }
        ActionButton("Delete from this phone", actions.delete, Modifier.fillMaxWidth(), ButtonKind.Destructive)
    }
}
