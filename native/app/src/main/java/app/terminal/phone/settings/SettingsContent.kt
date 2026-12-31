package app.terminal.phone.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Stepper
import app.terminal.phone.ui.TerminalColors
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.terminalColors

private const val SMALLEST = 6
private const val LARGEST = 48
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

@Composable
fun SettingsContent(state: SettingsState, version: String, actions: SettingsActions) {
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
        TerminalSection(state, actions)
        Group("Appearance") {
            Choice("App colours") {
                Picker(listOf("system" to "System", "light" to "Light", "dark" to "Dark"), state.appearance) {
                    actions.set("appearance", it)
                }
            }
        }
        About(version, actions)
    }
}

@Composable
private fun TerminalSection(state: SettingsState, actions: SettingsActions) {
    val palette = terminalColors()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Terminal", Modifier.padding(top = 12.dp), style = Type.label, color = colors.mutedForeground)
        TerminalPreview(palette, state.style)
        Group {
            ListRow("Theme", value = state.theme, onClick = actions.themes)
            FontChoice(state, actions)
            SizeRow(state.style.size) { actions.set("fontSize", it.toDouble()) }
            Choice("Cursor") {
                Picker(listOf("bar" to "Bar", "block" to "Block", "underline" to "Underline"), state.style.cursor) {
                    actions.set("cursorStyle", it)
                }
            }
            SwitchRow("Blinking cursor", state.style.blink) { actions.set("cursorBlink", it) }
            Choice("Scrollback", "Lines kept") {
                // One set on another device is offered too, so that something is always chosen.
                val choices = (SCROLLBACKS + state.scrollback).distinct().sorted().map { "$it" to "%,d".format(it) }
                Picker(choices, "${state.scrollback}") { actions.set("scrollbackLines", it.toInt()) }
                Text(
                    "Cursor and scrollback apply to terminals you open from now on.",
                    style = Type.tiny,
                    color = colors.mutedForeground
                )
            }
        }
    }
}

@Composable
private fun FontChoice(state: SettingsState, actions: SettingsActions) {
    Choice("Font") {
        val choices = listOf("jetbrains" to "JetBrains", "system" to "System") +
            if (state.hasOwnFont) listOf("own" to "Your file") else emptyList()
        Picker(choices, state.font) { actions.font(it, state.bold) }
        state.fontProblem?.let { Text(it, style = Type.small, color = colors.destructive) }
    }
    ListRow(
        if (state.hasOwnFont) "Use another font file" else "Use a font file",
        "A .ttf or .otf from this phone",
        onClick = actions.pickFont
    )
    SwitchRow("Bold text", state.bold) { actions.font(state.font, it) }
}

/** A [Segmented] that buzzes when the choice changes. */
@Composable
private fun Picker(options: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
    val tick = rememberTick()
    Segmented(options, value) {
        if (it != value) {
            tick()
            onChange(it)
        }
    }
}

/** A setting whose choices are all in view, under its name. */
@Composable
private fun Choice(title: String, value: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(16.dp, 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row {
            Text(title, Modifier.weight(1f), style = Type.strong, color = colors.foreground)
            if (value != null) Text(value, style = Type.small, color = colors.mutedForeground)
        }
        content()
    }
}

@Composable
private fun SwitchRow(title: String, on: Boolean, onChange: (Boolean) -> Unit) {
    val tick = rememberTick()
    Row(
        Modifier.fillMaxWidth().toggleable(on, role = Role.Switch) {
            tick()
            onChange(it)
        }.heightIn(min = 48.dp).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(title, Modifier.weight(1f), style = Type.strong, color = colors.foreground)
        Switch(on, null)
    }
}

@Composable
private fun SizeRow(size: Int, onChange: (Int) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text("Text size", Modifier.weight(1f), style = Type.strong, color = colors.foreground)
        Stepper(size, SMALLEST..LARGEST, "Smaller text", "Larger text", onChange)
    }
}

@Composable
private fun About(version: String, actions: SettingsActions) {
    Group("About") {
        ListRow("Version", value = version)
        ListRow("What’s new", onClick = { actions.open("/releases") })
        ListRow("Report a problem", onClick = { actions.open("/issues/new") })
        ListRow("Source code", onClick = { actions.open("") })
        ListRow("Licence", onClick = actions.licence)
    }
}
