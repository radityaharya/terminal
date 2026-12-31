package app.terminal.phone.docker

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.ServerCommand
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

/** What is wrong in a sentence, the command that fixes it, and a way to try again. */
@Composable
internal fun ProblemCard(problem: DockerProblem, onCopy: (String) -> Unit, onRetry: () -> Unit) {
    // Anything Docker is not to blame for, such as a login that failed, has no command to offer.
    if (problem.command == null) {
        Notice(problem.sentence, retry = onRetry)
        return
    }
    Column(Modifier.padding(horizontal = ROW_MARGIN, vertical = 24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(problem.sentence, style = Type.headline, color = colors.foreground)
        Text("Run this on the server:", style = Type.body, color = colors.mutedForeground)
        ServerCommand(problem.command, onCopy)
        ActionButton("Try again", onRetry, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
