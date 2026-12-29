package app.terminal.phone.settings

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import app.terminal.phone.Nav
import app.terminal.phone.sync.SyncState
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Minus
import com.composables.icons.lucide.Plus

private const val HOME = "https://github.com/radityaharya/terminal"

@Composable
fun SettingsScreen(nav: Nav) {
    val context = LocalContext.current
    var licence by remember { mutableStateOf<String?>(null) }
    var fontProblem by remember { mutableStateOf<String?>(null) }
    val pickFont = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) fontProblem = if (TerminalFont.take(uri)) null else "That file isn’t a font."
    }
    val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName
    val open = { path: String -> context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(HOME + path))) }
    Screen("Settings") {
        Group {
            ListRow("Sync", SyncState.summary, divider = false, onClick = nav::sync)
            ListRow("Themes", Settings.theme.getString("name"), onClick = nav::themes)
        }
        Card("Appearance") {
            Segmented(listOf("system" to "System", "light" to "Light", "dark" to "Dark"), Settings.appearance) { Settings.set("appearance", it) }
        }
        Card("Terminal font size") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconAction(Lucide.Minus, "Smaller", { Settings.set("fontSize", (Settings.fontSize - 1).coerceAtLeast(6f).toDouble()) })
                Text("${Settings.fontSize.toInt()}", style = Type.mono, color = colors.foreground)
                IconAction(Lucide.Plus, "Larger", { Settings.set("fontSize", (Settings.fontSize + 1).coerceAtMost(48f).toDouble()) })
            }
        }
        Card("Terminal font") {
            val choices = listOf("jetbrains" to "JetBrains", "system" to "System") + if (TerminalFont.hasOwn) listOf("own" to "Yours") else emptyList()
            Segmented(choices, TerminalFont.family) { TerminalFont.use(it) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Bold", Modifier.weight(1f), style = Type.body, color = colors.foreground)
                Switch(TerminalFont.bold, { TerminalFont.use(TerminalFont.family, it) })
            }
            fontProblem?.let { Text(it, style = Type.small, color = colors.destructive) }
            ActionButton("Use a font file", { pickFont.launch(arrayOf("font/*", "application/octet-stream")) }, kind = ButtonKind.Outline)
        }
        Card("Cursor") {
            Segmented(listOf("bar" to "Bar", "block" to "Block", "underline" to "Underline"), Settings.cursorStyle) { Settings.set("cursorStyle", it) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Blinking", Modifier.weight(1f), style = Type.body, color = colors.foreground)
                Switch(Settings.cursorBlink, { Settings.set("cursorBlink", it) })
            }
        }
        Card("Scrollback lines") {
            Segmented(listOf("1000" to "1,000", "10000" to "10,000", "100000" to "100,000"), "${Settings.scrollback}") { Settings.set("scrollbackLines", it.toInt()) }
            Text("Cursor and scrollback apply to terminals opened from now on.", style = Type.small, color = colors.mutedForeground)
        }
        Group("About") {
            ListRow("Terminal", "Version $version", divider = false)
            ListRow("What’s new", "The releases on GitHub", onClick = { open("/releases") })
            ListRow("Report a problem", "Opens a new issue on GitHub", onClick = { open("/issues/new") })
            ListRow("Source code", HOME.removePrefix("https://"), onClick = { open("") })
            ListRow("Licence", onClick = { licence = context.assets.open("LICENSE.txt").bufferedReader().readText() })
        }
    }
    licence?.let { text ->
        Sheet({ licence = null }) {
            Text(text, style = Type.tiny, color = colors.foreground)
            ActionButton("Close", { licence = null }, kind = ButtonKind.Outline)
        }
    }
}
