package app.terminal.phone.terminal

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.servers.HostRow
import app.terminal.phone.servers.HostTile
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.TerminalColors
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.slice
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.RotateCw
import com.composables.icons.lucide.X

class SessionActions(
    val open: (key: String) -> Unit = {},
    val close: (SessionCard) -> Unit = {},
    val reconnect: (key: String) -> Unit = {},
    /** Shows the Ports screen of a server. */
    val browse: (HostPort) -> Unit = {},
    val stop: (HostPort) -> Unit = {},
    val connect: (serverId: String) -> Unit = {},
    val hosts: () -> Unit = {}
)

@Composable
fun SessionListContent(
    state: SessionListState,
    look: TerminalColors,
    actions: SessionActions = SessionActions(),
    listState: LazyListState = rememberLazyListState()
) {
    Screen("Sessions", scroll = false) {
        LazyColumn(Modifier.fillMaxSize(), listState, PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp)) {
            if (state.sessions.isEmpty()) {
                item("none") { NothingOpen(state.ports.isNotEmpty(), actions.hosts) }
                if (state.recent.isNotEmpty()) item("recent") { Heading("Recent") }
                itemsIndexed(state.recent, key = { _, host -> "recent/${host.id}" }) { index, host ->
                    HostRow(host, index == 0, index == state.recent.lastIndex, { actions.connect(host.id) })
                }
            }
            items(state.sessions, key = { it.key }) { Card(it, look, actions) }
            if (state.ports.isNotEmpty()) item("ports") { Heading("Open ports") }
            itemsIndexed(state.ports, key = { _, port -> "port/${port.port.local}" }) { index, port ->
                PortRow(port, index == 0, index == state.ports.lastIndex, actions)
            }
        }
    }
}

@Composable
private fun Heading(text: String) {
    Text(text, Modifier.padding(start = 4.dp, top = 16.dp, bottom = 8.dp), style = Type.label, color = colors.mutedForeground)
}

@Composable
private fun NothingOpen(portsOpen: Boolean, onHosts: () -> Unit) {
    Column(Modifier.padding(top = if (portsOpen) 0.dp else 48.dp)) {
        Empty("No terminals open", "Open terminals show up here.") {
            ActionButton("Go to hosts", onHosts, Modifier.padding(top = 8.dp))
        }
    }
}

/** A terminal, with a glimpse of what is on it. */
@Composable
private fun Card(card: SessionCard, look: TerminalColors, actions: SessionActions) {
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.padding(bottom = 12.dp).fillMaxWidth().clip(shape).background(colors.card).border(1.dp, colors.border, shape)
            .clickable(onClickLabel = "Open terminal") { actions.open(card.key) }
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = 12.dp, top = 8.dp, bottom = 8.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            HostTile(card.icon, card.color)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(card.title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Status(card)
            }
            IconAction(Lucide.X, "Close ${card.title}", { actions.close(card) }, colors.mutedForeground)
        }
        // While logging in there is nothing on the terminal yet, so what the login says goes there.
        val waiting = card.status == Status.Connecting && card.lines.isEmpty()
        Glimpse(if (waiting && card.note.isNotEmpty()) listOf(card.note) else card.lines, look)
        if (card.status == Status.Over) {
            Ended(card.note) { actions.reconnect(card.key) }
        } else if (!waiting && card.note.isNotEmpty()) {
            Text(
                card.note,
                Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp),
                style = Type.small,
                color = colors.mutedForeground,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

/** Why a terminal is over, beside the way back into it. */
@Composable
private fun Ended(why: String, onReconnect: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(why, Modifier.weight(1f), style = Type.small, color = colors.mutedForeground, maxLines = 3, overflow = TextOverflow.Ellipsis)
        ActionButton("Reconnect", onReconnect, kind = ButtonKind.Secondary, icon = Lucide.RotateCw)
    }
}

@Composable
private fun Status(card: SessionCard) {
    val ink = when (card.status) {
        Status.Connecting -> colors.warning
        Status.Connected -> colors.success
        Status.Over -> colors.destructive
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        val word = card.status.label
        // An ellipsis already sets the word apart from the address.
        Text(if (word.endsWith("…")) word else "$word ·", style = Type.small, color = ink, maxLines = 1)
        Text(
            card.address,
            Modifier.weight(1f, fill = false),
            style = Type.small,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/** The last lines on the terminal's own background. Always as tall, so that cards don't jump. */
@Composable
private fun Glimpse(lines: List<String>, look: TerminalColors) {
    Column(
        Modifier.padding(start = 12.dp, end = 12.dp, bottom = 10.dp).fillMaxWidth().clip(RoundedCornerShape(10.dp))
            .background(look.background).border(1.dp, colors.border, RoundedCornerShape(10.dp)).padding(10.dp, 8.dp)
    ) {
        repeat(GLIMPSE) { Line(lines.getOrNull(it).orEmpty(), look.foreground) }
    }
}

@Composable
private fun Line(text: String, ink: Color) {
    Text(
        text,
        style = Type.mono.copy(fontSize = 12.sp, lineHeight = 17.sp, textDirection = TextDirection.Ltr),
        color = ink,
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Ellipsis
    )
}

@Composable
private fun PortRow(open: HostPort, first: Boolean, last: Boolean, actions: SessionActions) {
    Column(Modifier.fillMaxWidth().slice(first, last)) {
        if (!first) HorizontalDivider(color = colors.border)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 68.dp)
                .padding(start = 16.dp, top = 8.dp, bottom = 8.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Column(Modifier.weight(1f)) {
                Text(open.port.address, style = Type.mono, color = colors.foreground, maxLines = 1)
                Text(
                    "Port ${open.port.remote} on ${open.host}",
                    style = Type.small,
                    color = colors.mutedForeground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            ActionButton("Open", { actions.browse(open) }, kind = ButtonKind.Secondary)
            IconAction(Lucide.X, "Stop port ${open.port.remote}", { actions.stop(open) }, colors.mutedForeground)
        }
    }
}
