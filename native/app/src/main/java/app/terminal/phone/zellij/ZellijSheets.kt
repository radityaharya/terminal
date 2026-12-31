package app.terminal.phone.zellij

import androidx.compose.runtime.Composable
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words

@Composable
internal fun ZellijSheets(sheet: ZellijSheet, actions: ZellijActions) {
    val close = { actions.show(null) }
    when (sheet) {
        is ZellijSheet.More -> {
            val session = sheet.session
            Sheet(close, session.name, statusText(session)) {
                Words(
                    listOf(
                        Word(if (session.ended) "Restore" else "Attach", main = true) { actions.start(session.name, session.mode) },
                        if (session.ended) {
                            Word("Delete", danger = true) { actions.show(ZellijSheet.Delete(session)) }
                        } else {
                            Word("End session", danger = true) { actions.show(ZellijSheet.End(session)) }
                        }
                    )
                )
            }
        }

        is ZellijSheet.End -> Confirm(
            title = "End “${sheet.session.name}”?",
            detail = "What runs in it stops. Zellij saves the session first, so you can restore it.",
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
