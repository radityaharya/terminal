package app.terminal.phone.zellij

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Sheet
import uniffi.terminal_core.ZellijList
import uniffi.terminal_core.ZellijMode

@Composable
internal fun ZellijSheets(sheet: ZellijSheet, list: ZellijList?, actions: ZellijActions) {
    val close = { actions.show(null) }
    when (sheet) {
        is ZellijSheet.New -> NewSession(sheet.name, list?.sessions.orEmpty().map { it.name }, actions, close)

        is ZellijSheet.More -> Sheet(close, sheet.session.name, statusText(sheet.session)) {
            ActionButton("Attach", { actions.start(sheet.session.name, ZellijMode.ATTACH) }, Modifier.fillMaxWidth())
            ActionButton(
                "End session…",
                { actions.show(ZellijSheet.End(sheet.session)) },
                Modifier.fillMaxWidth(),
                ButtonKind.Destructive
            )
            ActionButton("Cancel", close, Modifier.fillMaxWidth(), ButtonKind.Outline)
        }

        is ZellijSheet.End -> Confirm(
            title = "End “${sheet.session.name}”?",
            detail = "What runs in it stops. Zellij saves the session first, so you can bring it back.",
            action = "End session",
            onDismiss = close
        ) { actions.end(sheet.session) }

        is ZellijSheet.Delete -> Confirm(
            title = "Delete “${sheet.session.name}”?",
            detail = "The ended session is removed for good. This can’t be undone.",
            action = "Delete session",
            onDismiss = close
        ) { actions.delete(sheet.session) }
    }
}

@Composable
private fun NewSession(free: String, taken: List<String>, actions: ZellijActions, close: () -> Unit) {
    var name by remember { mutableStateOf(free) }
    val problem = nameProblem(name, taken)
    val start = {
        if (problem == null) actions.start(name, ZellijMode.CREATE)
    }
    Sheet(close, "New session") {
        Field(name, { name = it }, "Name", problem = problem, exact = true, onDone = start)
        ActionButton("Start and attach", start, Modifier.fillMaxWidth(), enabled = problem == null)
        ActionButton("Cancel", close, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
