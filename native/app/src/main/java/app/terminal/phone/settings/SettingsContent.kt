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
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.TerminalColors
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.terminalColors
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Minus
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.RefreshCw

private const val SMALLEST = 6
private const val LARGEST = 48

class SettingsActions(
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

private fun keyCount(keys: Int?) = when (keys) {
    null -> "Counting…"
    0 -> "None yet. Add one to sign in with a key."
    1 -> "1 key on this phone"
    else -> "$keys keys on this phone"
}

@Composable
fun SettingsContent(state: SettingsState, version: String, actions: SettingsActions) {
    Screen("Settings") {
        Group {
            ListRow("SSH keys", keyCount(state.keys), Lucide.KeyRound, divider = false, tile = true, onClick = actions.keys)
            ListRow(
                "Sync",
                if (state.sync == "Off") "Off. Keep servers the same on your devices." else state.sync,
                Lucide.RefreshCw,
                tile = true,
                subtitleColor = if (state.syncTrouble) colors.destructive else colors.mutedForeground,
                onClick = actions.sync
            )
        }
        TerminalSection(state, actions)
        Group("Appearance") {
            Choice("App colours", divider = false) {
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
        Text("Terminal", Modifier.padding(start = 4.dp, top = 8.dp), style = Type.label, color = colors.mutedForeground)
        TerminalPreview(palette, state.style)
        Group {
            ListRow("Theme", state.theme, divider = false, onClick = actions.themes, trailing = { ThemeDots(palette) })
            FontChoice(state, actions)
            SizeRow(state.style.size) { actions.set("fontSize", it.toDouble()) }
            Choice("Cursor") {
                Picker(listOf("bar" to "Bar", "block" to "Block", "underline" to "Underline"), state.style.cursor) {
                    actions.set("cursorStyle", it)
                }
            }
            SwitchRow("Blinking cursor", state.style.blink) { actions.set("cursorBlink", it) }
            Choice("Scrollback", "%,d lines".format(state.scrollback)) {
                Picker(listOf("1000" to "1,000", "10000" to "10,000", "100000" to "100,000"), "${state.scrollback}") {
                    actions.set("scrollbackLines", it.toInt())
                }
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
private fun Choice(title: String, value: String? = null, divider: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    if (divider) HorizontalDivider(color = colors.border)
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
    HorizontalDivider(color = colors.border)
    Row(
        Modifier.fillMaxWidth().toggleable(on, role = Role.Switch) {
            tick()
            onChange(it)
        }.heightIn(min = 60.dp).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(title, Modifier.weight(1f), style = Type.strong, color = colors.foreground)
        Switch(on, null)
    }
}

@Composable
private fun SizeRow(size: Int, onChange: (Int) -> Unit) {
    val tick = rememberTick()
    fun step(by: Int) {
        val next = (size + by).coerceIn(SMALLEST, LARGEST)
        if (next != size) {
            tick()
            onChange(next)
        }
    }
    HorizontalDivider(color = colors.border)
    Row(
        Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 16.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text("Text size", Modifier.weight(1f), style = Type.strong, color = colors.foreground)
        Row(
            Modifier.clip(CircleShape).background(colors.muted),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconAction(Lucide.Minus, "Smaller text", { step(-1) }, if (size > SMALLEST) colors.foreground else colors.mutedForeground)
            Text("$size", Modifier.widthIn(min = 28.dp), style = Type.mono, color = colors.foreground, textAlign = TextAlign.Center)
            IconAction(Lucide.Plus, "Larger text", { step(1) }, if (size < LARGEST) colors.foreground else colors.mutedForeground)
        }
    }
}

/** The theme's background and three of its colours, and the way on. */
@Composable
private fun ThemeDots(palette: TerminalColors) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.clip(CircleShape).background(palette.background).border(1.dp, colors.border, CircleShape)
                .padding(6.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            for (index in listOf(1, 2, 4)) Box(Modifier.size(12.dp).clip(CircleShape).background(Color(palette.ansi[index])))
        }
        Icon(Lucide.ChevronRight, null, Modifier.padding(end = 8.dp).size(18.dp), tint = colors.mutedForeground)
    }
}

@Composable
private fun About(version: String, actions: SettingsActions) {
    Group("About") {
        ListRow("Terminal", "Version $version", divider = false)
        ListRow("What’s new", "The releases on GitHub", onClick = { actions.open("/releases") })
        ListRow("Report a problem", "Opens a new issue on GitHub", onClick = { actions.open("/issues/new") })
        ListRow("Source code", "github.com/radityaharya/terminal", onClick = { actions.open("") })
        ListRow("Licence", "The terms of this app", onClick = actions.licence)
    }
}
