package app.terminal.phone.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** Pick, import, export and delete themes. Their colours are edited on a computer. */
@Composable
fun ThemesScreen(nav: Nav) {
    val graph = LocalGraph.current
    val context = LocalContext.current
    var chosen by remember { mutableStateOf<JSONObject?>(null) }
    var deleting by remember { mutableStateOf<JSONObject?>(null) }
    var exporting by remember { mutableStateOf<JSONObject?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val import = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        error = try {
            // A real theme file has about 3 KB.
            val bytes = context.contentResolver.openInputStream(uri)!!.use { it.readNBytes(65_537) }
            require(bytes.size <= 65_536) { "The file is too large for a theme." }
            val theme = JSONObject(graph.profiles.readTheme(String(bytes))).put("id", UUID.randomUUID().toString())
            graph.settings.saveThemes(graph.settings.ownThemes + theme, theme.getString("id"))
            null
        } catch (failed: Exception) {
            failed.message ?: "Couldn’t read the file."
        }
    }
    val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        val theme = exporting
        if (uri == null || theme == null) return@rememberLauncherForActivityResult
        error = try {
            context.contentResolver.openOutputStream(uri)!!.use { it.write(graph.profiles.themeFile(theme.toString()).toByteArray()) }
            null
        } catch (failed: Exception) {
            failed.message ?: "Couldn’t write the file."
        }
    }
    Screen("Themes", onBack = nav::back) {
        error?.let { Notice(it) }
        Group {
            graph.settings.themes.forEachIndexed { index, theme ->
                val id = theme.getString("id")
                ListRow(
                    theme.getString("name"),
                    if (index == 0) "Built in" else null,
                    divider = index > 0,
                    onClick = { graph.settings.set("theme", id) },
                    onLongClick = { chosen = theme },
                    trailing = {
                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                            val look = theme.getJSONObject("dark").getJSONObject("interface")
                            for (name in listOf("background", "brand", "foreground")) {
                                Box(
                                    Modifier.size(
                                        14.dp
                                    ).clip(CircleShape).background(Color(android.graphics.Color.parseColor(look.getString(name))))
                                )
                            }
                            RadioButton(id == graph.settings.theme.getString("id"), { graph.settings.set("theme", id) })
                        }
                    }
                )
            }
        }
        Text("Hold a theme to copy, edit, export or delete it.", style = Type.small, color = colors.mutedForeground)
        ActionButton("Import a theme file", {
            import.launch(arrayOf("application/json", "application/octet-stream"))
        }, kind = ButtonKind.Secondary)
        ActionButton("Export the theme in use", {
            exporting = graph.settings.theme
            export.launch("${graph.settings.theme.getString("name").lowercase().replace(Regex("[^\\p{L}\\p{N}_-]"), "-").trim('-')}.json")
        }, kind = ButtonKind.Outline)
    }
    chosen?.let { theme ->
        Sheet({ chosen = null }) {
            Group(theme.getString("name")) {
                if (theme.getString("id") != "default") {
                    ListRow("Edit colours", divider = false, onClick = {
                        chosen = null
                        nav.editTheme(theme.getString("id"))
                    })
                }
                ListRow("Make a copy to edit", divider = theme.getString("id") != "default", onClick = {
                    chosen = null
                    val copy = JSONObject(
                        theme.toString()
                    ).put("id", UUID.randomUUID().toString()).put("name", "${theme.getString("name")} copy".take(60))
                    graph.settings.saveThemes(graph.settings.ownThemes + copy, copy.getString("id"))
                    nav.editTheme(copy.getString("id"))
                })
                ListRow("Export", onClick = {
                    chosen = null
                    exporting = theme
                    export.launch("theme.json")
                })
                if (theme.getString("id") != "default") {
                    ListRow("Delete", onClick = {
                        chosen = null
                        deleting = theme
                    })
                }
            }
        }
    }
    deleting?.let { theme ->
        Confirm("Delete ${theme.getString("name")}?", "It goes from every device that syncs.", "Delete", { deleting = null }) {
            val id = theme.getString("id")
            graph.settings.saveThemes(
                graph.settings.ownThemes.filter { it.getString("id") != id },
                graph.settings.theme.getString("id").takeIf { it != id } ?: "default"
            )
        }
    }
}
