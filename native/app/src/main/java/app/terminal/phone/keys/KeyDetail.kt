package app.terminal.phone.keys

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.Share2
import com.composables.icons.lucide.SquareTerminal
import com.composables.icons.lucide.Trash2

/** What was last copied from a key's sheet. */
enum class Copied { PublicKey, Command }

class KeyActions(
    val dismiss: () -> Unit = {},
    val copyPublic: () -> Unit = {},
    val copyCommand: () -> Unit = {},
    val share: () -> Unit = {},
    val delete: () -> Unit = {}
)

@Composable
fun KeyDetail(item: KeyItem, copied: Copied?, actions: KeyActions) {
    val key = item.key
    Sheet(actions.dismiss, key.name, key.about) {
        Section("Public key", "Safe to share. A server that has it lets this phone in.")
        Code(key.publicLine, lines = 3)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton(
                if (copied == Copied.PublicKey) "Copied" else "Copy",
                actions.copyPublic,
                Modifier.weight(1f),
                icon = if (copied == Copied.PublicKey) Lucide.Check else Lucide.Copy
            )
            ActionButton("Share", actions.share, Modifier.weight(1f), ButtonKind.Secondary, icon = Lucide.Share2)
        }
        Section("Add it to a server", "Paste this line in a shell on the server. Running it twice does no harm.")
        Code(installCommand(key.publicLine), lines = 3)
        ActionButton(
            if (copied == Copied.Command) "Copied, now paste it on the server" else "Copy command",
            actions.copyCommand,
            Modifier.fillMaxWidth(),
            ButtonKind.Secondary,
            icon = if (copied == Copied.Command) Lucide.Check else Lucide.SquareTerminal
        )
        Section("Fingerprint")
        SelectionContainer { Code(key.fingerprint, lines = 2) }
        Section("Servers")
        if (item.usedBy.isEmpty()) {
            Text("No server has this key picked.", style = Type.small, color = colors.mutedForeground)
        } else {
            Group {
                item.usedBy.forEachIndexed { index, server -> ListRow(server, icon = Lucide.Server, divider = index > 0) }
            }
        }
        ActionButton("Delete from this phone", actions.delete, Modifier.fillMaxWidth(), ButtonKind.Destructive, icon = Lucide.Trash2)
    }
}

@Composable
private fun Section(title: String, detail: String? = null) {
    Column(Modifier.padding(start = 4.dp, top = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, style = Type.strong, color = colors.foreground)
        if (detail != null) Text(detail, style = Type.small, color = colors.mutedForeground)
    }
}

/** Text that is copied exactly, so it reads left to right in every language. */
@Composable
private fun Code(text: String, lines: Int) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Text(
            text,
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted).padding(12.dp),
            style = Type.mono.copy(fontSize = 12.sp, lineHeight = 18.sp),
            color = colors.foreground,
            maxLines = lines,
            overflow = TextOverflow.Ellipsis
        )
    }
}
