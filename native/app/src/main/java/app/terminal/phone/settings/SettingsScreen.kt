package app.terminal.phone.settings

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Toasts
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

private const val HOME = "https://github.com/radityaharya/terminal"

@Composable
fun SettingsScreen(nav: Nav) {
    val model = graphViewModel { SettingsViewModel(it) }
    val state by model.state.collectAsStateWithLifecycle()
    val licence by model.licence.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val pickFont = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) model.takeFont(uri)
    }
    val version = remember { context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty() }
    LaunchedEffect(Unit) { model.refresh() }
    SettingsContent(
        state,
        version,
        SettingsActions(
            keys = nav::keys,
            sync = nav::sync,
            themes = nav::themes,
            set = model::set,
            font = model::setFont,
            pickFont = { pickFont.launch(arrayOf("font/*", "application/octet-stream")) },
            open = { path ->
                try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(HOME + path)))
                } catch (none: ActivityNotFoundException) {
                    Toasts.show("No browser to open the page with")
                }
            },
            licence = { model.showLicence { context.assets.open("LICENSE.txt").bufferedReader().use { it.readText() } } }
        )
    )
    licence?.let { LicenceSheet(it, model::hideLicence) }
}

@Composable
private fun LicenceSheet(text: String, onDismiss: () -> Unit) {
    Sheet(onDismiss, "Licence") {
        Text(text, style = Type.tiny, color = colors.foreground)
        ActionButton("Close", onDismiss, kind = ButtonKind.Outline)
    }
}
