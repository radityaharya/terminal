package app.terminal.phone.terminal

import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.terminal.phone.servers.Mark
import app.terminal.phone.servers.fill
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.edged

/** Fills the terminal until there is one, and reads like it: the command, and what came of it so far. */
@Composable
fun ConnectingPane(mark: Mark, address: String, said: List<String>, onCancel: () -> Unit, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxSize().background(colors.background)) {
        Column(Modifier.weight(1f).padding(horizontal = 24.dp, vertical = 8.dp)) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(colors.mutedForeground)) { append("ssh ") }
                    append(address)
                },
                Modifier.padding(bottom = 12.dp),
                style = Type.mono,
                color = colors.foreground
            )
            Column(Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite }, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                val steps = said.ifEmpty { listOf("Connecting…") }
                steps.forEachIndexed { index, step ->
                    Text(step, style = Type.mono, color = if (index == steps.lastIndex) colors.foreground else colors.mutedForeground)
                }
                BlinkingCursor(mark.fill())
            }
        }
        SayBar(null) { BarWord("Cancel", onCancel, quiet = true) }
    }
}

/** What a terminal has to say while it takes no keys, in the place of the keys. */
@Composable
private fun SayBar(problem: String?, words: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(colors.panel).heightIn(min = 52.dp).padding(horizontal = 24.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(24.dp)
    ) {
        Text(
            problem.orEmpty(),
            Modifier.weight(1f),
            style = Type.label,
            color = colors.destructive,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        words()
    }
}

@Composable
private fun BarWord(label: String, onClick: () -> Unit, quiet: Boolean = false) {
    Box(Modifier.heightIn(min = 52.dp).clickable(role = Role.Button, onClick = onClick), contentAlignment = Alignment.Center) {
        Text(label, style = Type.label, color = if (quiet) colors.mutedForeground else colors.foreground)
    }
}

@Composable
private fun BlinkingCursor(color: Color) {
    val shown by rememberInfiniteTransition().animateFloat(
        1f,
        0f,
        infiniteRepeatable(
            keyframes {
                durationMillis = 1_060
                1f at 0
                1f at 529
                0f at 530
                0f at 1_059
            }
        )
    )
    Box(Modifier.padding(top = 2.dp).size(8.dp, 17.dp).graphicsLayer { alpha = shown }.background(color))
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
fun Ending(why: String, remedy: Remedy, actions: EndedActions, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth()) {
        if (remedy != Remedy.Reconnect) {
            Column(Modifier.fillMaxWidth().padding(12.dp).edged().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Couldn’t sign in", style = Type.heading, color = colors.foreground)
                Text(why, Modifier.padding(bottom = 8.dp), style = Type.small, color = colors.mutedForeground)
                val whole = Modifier.fillMaxWidth()
                if (remedy == Remedy.AddKey) {
                    ActionButton("Add a key", actions.pickKey, whole)
                } else {
                    ActionButton("Put this key on the host", actions.installKey, whole)
                    ActionButton("Use another key", actions.pickKey, whole, ButtonKind.Outline)
                }
            }
        }
        SayBar(if (why == LOST) "Connection lost" else why.removeSuffix(".").takeIf { remedy == Remedy.Reconnect }) {
            BarWord("Close", actions.close, quiet = true)
            BarWord(if (remedy == Remedy.Reconnect) "Reconnect" else "Try again", actions.reconnect)
        }
    }
}
