package app.terminal.phone.keys

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.LocalGraph
import app.terminal.phone.settings.rememberTick
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Share2
import uniffi.terminal_core.PhoneKey

/** What was last copied, so that its button can say so. */
private enum class Copied { Command, PublicLine }

/** How to put a key on a server, so that the server lets this phone in. */
@Composable
fun InstallKey(key: PhoneKey, onCopy: (String) -> Unit, onShare: (String) -> Unit = rememberShare()) {
    var copied by remember(key.path) { mutableStateOf<Copied?>(null) }
    val tick = rememberTick()
    val command = remember(key.publicLine) { installCommand(key.publicLine) }
    fun copy(what: Copied, text: String) {
        tick()
        onCopy(text)
        copied = what
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Section("Put it on a server", "Run this on the server, from a computer that can sign in. Running it twice does no harm.")
        Code(command)
        ActionButton(
            if (copied == Copied.Command) "Copied, now run it on the server" else "Copy command",
            { copy(Copied.Command, command) },
            Modifier.fillMaxWidth(),
            icon = if (copied == Copied.Command) Lucide.Check else Lucide.Copy
        )
        Section("Or add the public key yourself", "It is safe to share. It goes in ~/.ssh/authorized_keys.")
        Code(key.publicLine)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton(
                if (copied == Copied.PublicLine) "Copied" else "Copy key",
                { copy(Copied.PublicLine, key.publicLine) },
                Modifier.weight(1f),
                ButtonKind.Secondary,
                icon = if (copied == Copied.PublicLine) Lucide.Check else Lucide.Copy
            )
            ActionButton("Share", { onShare(key.publicLine) }, Modifier.weight(1f), ButtonKind.Secondary, icon = Lucide.Share2)
        }
    }
}

/** [InstallKey] on its own, such as after a server refused a login. */
@Composable
fun InstallKeySheet(key: PhoneKey, onDismiss: () -> Unit) {
    val graph = LocalGraph.current
    Sheet(onDismiss, key.name, "The server lets this phone in once it has this key.") {
        InstallKey(key, graph::copy)
        ActionButton("Done", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun rememberShare(): (String) -> Unit {
    val context = LocalContext.current
    return remember(context) {
        { line: String ->
            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, line)
            context.startActivity(Intent.createChooser(send, "Share the public key"))
        }
    }
}

@Composable
internal fun Section(title: String, detail: String? = null) {
    Column(Modifier.padding(start = 4.dp, top = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, style = Type.strong, color = colors.foreground)
        if (detail != null) Text(detail, style = Type.small, color = colors.mutedForeground)
    }
}

/** Text that is copied exactly, so it reads left to right in every language. */
@Composable
internal fun Code(text: String) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Text(
            text,
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted).padding(12.dp),
            style = Type.mono.copy(fontSize = 12.sp, lineHeight = 18.sp),
            color = colors.foreground,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis
        )
    }
}
