package app.terminal.phone.docker

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide

/** What is wrong in a sentence, the command that fixes it, and a way to try again. */
@Composable
internal fun ProblemCard(problem: DockerProblem, onCopy: (String) -> Unit, onRetry: () -> Unit) {
    // Anything Docker is not to blame for, such as a login that failed, has no command to offer.
    if (problem.command == null) {
        Notice(problem.sentence, retry = onRetry)
        return
    }
    Card {
        Text(problem.sentence, style = Type.strong, color = colors.foreground)
        problem.command.let { command ->
            Text("Run this on the server:", style = Type.small, color = colors.mutedForeground)
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted).padding(start = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    command,
                    Modifier.weight(1f).padding(vertical = 12.dp),
                    style = Type.mono.copy(textDirection = TextDirection.Ltr),
                    color = colors.foreground
                )
                IconAction(Lucide.Copy, "Copy the command", { onCopy(command) })
            }
        }
        ActionButton("Try again", onRetry, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
