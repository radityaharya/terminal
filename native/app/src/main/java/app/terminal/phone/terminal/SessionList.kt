package app.terminal.phone.terminal

import androidx.compose.runtime.Composable
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.servers.sign
import app.terminal.phone.servers.tint
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.SquareTerminal
import com.composables.icons.lucide.X

/** Every open terminal: what tabs are on the desktop. */
@Composable
fun SessionList(nav: Nav) {
    val graph = LocalGraph.current
    Screen("Sessions") {
        if (graph.sessions.all.isEmpty()) {
            Empty("Nothing open", "Terminals you open stay here.")
        } else {
            Group {
                graph.sessions.all.forEachIndexed { index, session ->
                    ListRow(
                        session.title,
                        if (session.status ==
                            Status.Connected
                        ) {
                            session.transcript.glance.ifEmpty { session.status.label }
                        } else {
                            session.status.label
                        },
                        session.server.sign, divider = index > 0, tile = true, iconTint = session.server.tint ?: colors.foreground,
                        subtitleColor = if (session.status == Status.Over) colors.destructive else colors.mutedForeground,
                        onClick = { nav.terminal(session.key) },
                        trailing = { IconAction(Lucide.X, "Close ${session.title}", { graph.sessions.close(session.key) }) }
                    )
                }
            }
        }
    }
}
