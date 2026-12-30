package app.terminal.phone.settings

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel

/** Whether the app is showing its dark side now, which is the side of a theme to preview. */
@Composable
fun showsDark() = when (LocalGraph.current.settings.appearance) {
    "light" -> false
    "dark" -> true
    else -> isSystemInDarkTheme()
}

/** Pick, import, export, copy and delete themes. */
@Composable
fun ThemesScreen(nav: Nav) {
    val model = graphViewModel { ThemesViewModel(it) }
    val state by model.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var menu by rememberSaveable { mutableStateOf<String?>(null) }
    var exporting by rememberSaveable { mutableStateOf("") }
    val import = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) model.import(context.applicationContext, uri)
    }
    val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) model.export(context.applicationContext, exporting, uri)
    }
    ThemesContent(
        state,
        showsDark(),
        onBack = nav::back,
        onUse = model::use,
        onMenu = { menu = it },
        onNew = { model.create(nav::editTheme) },
        onImport = { import.launch(arrayOf("application/json", "application/octet-stream")) }
    )
    state.themes.firstOrNull { it.id == menu }?.let { theme ->
        ThemeMenu(
            theme,
            onDismiss = { menu = null },
            onEdit = { nav.editTheme(theme.id) },
            onCopy = { model.copy(theme.id, nav::editTheme) },
            onExport = {
                exporting = theme.id
                export.launch(model.fileName(theme.id))
            },
            onDelete = { model.delete(theme.id) }
        )
    }
}
