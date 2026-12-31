package app.terminal.phone.settings

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ChoiceSheet
import app.terminal.phone.ui.Cursor
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Stepper
import app.terminal.phone.ui.SwitchRow
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.terminalColors

private const val SMALLEST = 6
private const val LARGEST = 48
private val CURSORS = listOf("bar" to "Bar", "block" to "Block", "underline" to "Underline")
private val APPEARANCES = listOf("system" to "Same as phone", "light" to "Light", "dark" to "Dark")
private val SCROLLBACKS = listOf(1_000, 10_000, 100_000)

class SettingsActions(
    val back: () -> Unit = {},
    val keys: () -> Unit = {},
    val sync: () -> Unit = {},
    val themes: () -> Unit = {},
    val set: (String, Any) -> Unit = { _, _ -> },
    val font: (String, Boolean) -> Unit = { _, _ -> },
    val pickFont: () -> Unit = {},
    /** A path of the project's page on GitHub. */
    val open: (String) -> Unit = {},
    val licence: () -> Unit = {}
)

/** A setting whose choices are open in a sheet. */
private enum class Choosing { Font, Cursor, Scrollback, Appearance }

@Composable
fun SettingsContent(state: SettingsState, version: String, actions: SettingsActions) {
    var choosing by rememberSaveable { mutableStateOf<Choosing?>(null) }
    Screen("Settings", actions.back) {
        Group {
            ListRow("SSH keys", value = state.keys?.let { if (it == 0) "None" else "$it" }.orEmpty(), onClick = actions.keys)
            ListRow(
                "Sync",
                value = state.sync,
                subtitleColor = if (state.syncTrouble) colors.destructive else colors.mutedForeground,
                onClick = actions.sync
            )
        }
        Group("Terminal") {
            TerminalPreview(terminalColors(), state.style, Modifier.padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 8.dp))
            ListRow("Theme", value = state.theme, onClick = actions.themes)
            ListRow("Font", state.fontProblem, value = fonts(state).toMap()[state.font], subtitleColor = fontInk(state), onClick = {
                choosing = Choosing.Font
            })
            ListRow("Text size", trailing = {
                Stepper(state.style.size, SMALLEST..LARGEST, "Smaller text", "Larger text") { actions.set("fontSize", it.toDouble()) }
            })
            SwitchRow("Bold text", state.bold) { actions.font(state.font, it) }
            ListRow("Cursor", value = CURSORS.toMap()[state.style.cursor], onClick = { choosing = Choosing.Cursor })
            SwitchRow("Blinking cursor", state.style.blink) { actions.set("cursorBlink", it) }
            ListRow("Lines kept", value = "%,d".format(state.scrollback), onClick = { choosing = Choosing.Scrollback })
        }
        Group("App") {
            ListRow("Appearance", value = APPEARANCES.toMap()[state.appearance], onClick = { choosing = Choosing.Appearance })
        }
        Group("About") {
            ListRow("What’s new", onClick = { actions.open("/releases") })
            ListRow("Report a problem", onClick = { actions.open("/issues/new") })
            ListRow("Source code", onClick = { actions.open("") })
            ListRow("Licence", onClick = actions.licence)
            ListRow("Version", value = version)
        }
    }
    choosing?.let { Choose(it, state, actions) { choosing = null } }
}

/** Opens the files of the phone, among the names of fonts. */
private const val PICK_FONT = "pick"

private fun fonts(state: SettingsState) = listOf("jetbrains" to "JetBrains Mono", "system" to "System") +
    if (state.hasOwnFont) listOf("own" to "Your file") else emptyList()

@Composable
private fun fontInk(state: SettingsState) = if (state.fontProblem == null) colors.mutedForeground else colors.destructive

@Composable
private fun Choose(what: Choosing, state: SettingsState, actions: SettingsActions, onDismiss: () -> Unit) = when (what) {
    Choosing.Font -> {
        val file = PICK_FONT to if (state.hasOwnFont) "Another .ttf or .otf file…" else "A .ttf or .otf file…"
        ChoiceSheet("Font", fonts(state) + file, state.font, onDismiss) {
            if (it == PICK_FONT) actions.pickFont() else actions.font(it, state.bold)
        }
    }

    Choosing.Cursor -> ChoiceSheet("Cursor in new terminals", CURSORS, state.style.cursor, onDismiss) { actions.set("cursorStyle", it) }

    Choosing.Scrollback -> {
        // One set on another device is offered too, so that something is always chosen.
        val choices = (SCROLLBACKS + state.scrollback).distinct().sorted().map { "$it" to "%,d".format(it) }
        ChoiceSheet("Lines kept in new terminals", choices, "${state.scrollback}", onDismiss) { actions.set("scrollbackLines", it.toInt()) }
    }

    Choosing.Appearance -> ChoiceSheet("Appearance", APPEARANCES, state.appearance, onDismiss) { actions.set("appearance", it) }
}
