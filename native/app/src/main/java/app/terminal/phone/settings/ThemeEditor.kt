package app.terminal.phone.settings

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.ui.Confirm

/** Every colour of a theme of one's own, with the terminal they make always in view. */
@Composable
fun ThemeEditor(id: String, nav: Nav) {
    val dark = showsDark()
    val model = graphViewModel(id) { ThemeEditorViewModel(it, id, if (dark) "dark" else "light") }
    val state by model.state.collectAsStateWithLifecycle()
    var painting by remember { mutableStateOf<Spot?>(null) }
    var leaving by rememberSaveable { mutableStateOf(false) }
    val editing = state as? EditorState.Editing
    if (editing == null) {
        LaunchedEffect(Unit) { nav.back() }
        return
    }
    val back = { if (editing.changed) leaving = true else nav.back() }
    BackHandler(editing.changed) { leaving = true }
    ThemeEditorContent(
        editing,
        onBack = back,
        onSide = model::side,
        onName = model::rename,
        onSpot = { painting = it },
        onSave = { model.save(nav::back) }
    )
    painting?.let { spot ->
        val value = editing.groups.flatMap { it.second }.first { it.spot == spot }.value
        val own = editing.groups.flatMap { it.second }.map { it.value.lowercase() }.distinct()
        ColorSheet(spot.label, value, own, onDismiss = { painting = null }) {
            model.paint(spot, it)
            painting = null
        }
    }
    if (leaving) {
        Confirm("Discard your changes?", "The theme stays as it was saved.", "Discard", { leaving = false }) { nav.back() }
    }
}
