package app.terminal.phone.terminal

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.RotateCw
import com.composables.icons.lucide.Server

/** Fills the terminal until there is one. */
@Composable
fun ConnectingPane(title: String, address: String, progress: String, onCancel: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxSize().background(colors.background).padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically)
    ) {
        Box(Modifier.size(64.dp).clip(RoundedCornerShape(20.dp)).background(colors.muted), contentAlignment = Alignment.Center) {
            Icon(Lucide.Server, null, Modifier.size(28.dp), tint = colors.foreground)
        }
        Text(
            title,
            Modifier.padding(top = 8.dp),
            style = Type.headline,
            color = colors.foreground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            address,
            style = Type.mono,
            color = colors.mutedForeground,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        LinearProgressIndicator(Modifier.padding(vertical = 12.dp).size(160.dp, 4.dp), color = colors.foreground, trackColor = colors.muted)
        Text(progress.ifEmpty { "Connecting…" }, style = Type.small, color = colors.mutedForeground, textAlign = TextAlign.Center)
        ActionButton("Cancel", onCancel, kind = ButtonKind.Outline)
    }
}

/** What helps after a terminal ended. */
enum class Remedy {
    /** Nothing but trying again. */
    Reconnect,

    /** The server turned the login down, and there is no key for it on this phone. */
    AddKey,

    /** The server turned the login down though a key was offered: it doesn't know the key. */
    InstallKey
}

class EndedActions(
    val reconnect: () -> Unit = {},
    val pickKey: () -> Unit = {},
    val installKey: () -> Unit = {},
    val close: () -> Unit = {}
)

/** Says why a terminal is over, under what it had shown, with the way back in. */
@Composable
fun EndedCard(why: String, remedy: Remedy, actions: EndedActions, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(20.dp)
    val lost = remedy == Remedy.Reconnect
    Column(
        modifier.fillMaxWidth().padding(12.dp).clip(shape).background(colors.card).border(1.dp, colors.border, shape).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(if (lost) "Not connected" else "Couldn’t sign in", style = Type.heading, color = colors.foreground)
        Text(why, style = Type.small, color = colors.mutedForeground)
        val whole = Modifier.fillMaxWidth()
        if (remedy == Remedy.AddKey) ActionButton("Add a key", actions.pickKey, whole, icon = Lucide.KeyRound)
        if (remedy == Remedy.InstallKey) {
            ActionButton("Put this key on the host", actions.installKey, whole, icon = Lucide.KeyRound)
            ActionButton("Use another key", actions.pickKey, whole, ButtonKind.Outline)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton("Close", actions.close, Modifier.weight(1f), ButtonKind.Secondary)
            ActionButton(
                if (lost) "Reconnect" else "Try again",
                actions.reconnect,
                Modifier.weight(1f),
                if (lost) ButtonKind.Primary else ButtonKind.Secondary,
                icon = Lucide.RotateCw
            )
        }
    }
}
