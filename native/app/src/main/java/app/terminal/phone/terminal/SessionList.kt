package app.terminal.phone.terminal

import androidx.compose.runtime.Composable
import app.terminal.phone.Nav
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
    Screen("Sessions") {
        if (Sessions.all.isEmpty()) {
            Empty("Nothing open", "Terminals you open stay here.")
        } else Group {
            Sessions.all.forEachIndexed { index, session ->
                ListRow(
                    session.title, session.status.label, Lucide.SquareTerminal, divider = index > 0,
                    subtitleColor = if (session.status == Status.Connected) colors.success else colors.mutedForeground,
                    onClick = { nav.terminal(session.key) },
                    trailing = { IconAction(Lucide.X, "Close ${session.title}", { Sessions.close(session.key) }) },
                )
            }
        }
    }
}
