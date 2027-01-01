package app.terminal.phone.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import uniffi.terminal_core.CoreException

data class SpotColour(val spot: Spot, val value: String)

sealed interface EditorState {
    /** There is no such theme to edit. */
    data object Gone : EditorState

    data class Editing(
        val name: String,
        /** `dark` or `light`. */
        val side: String,
        val look: ThemeLook,
        val groups: List<Pair<String, List<SpotColour>>>,
        val changed: Boolean,
        val style: TerminalStyle,
        val problem: String? = null
    ) : EditorState {
        val nameProblem = themeNameProblem(name)
    }
}

private data class Draft(val theme: JSONObject?, val side: String, val changed: Boolean = false, val problem: String? = null)

/** Edits a copy of a theme of one's own. The core checks the whole theme before it is saved. */
class ThemeEditorViewModel(private val graph: AppGraph, private val id: String, side: String) : ViewModel() {
    private val draft = MutableStateFlow(
        Draft(graph.settings.ownThemes.firstOrNull { it.getString("id") == id }?.let { JSONObject(it.toString()) }, side)
    )

    val state = draft.map(::show).stateIn(viewModelScope, SharingStarted.Eagerly, show(draft.value))

    private fun show(draft: Draft): EditorState {
        val theme = draft.theme ?: return EditorState.Gone
        val groups = theme.spots(draft.side).map { (title, spots) ->
            title to spots.map { SpotColour(it, theme.colour(draft.side, it)) }
        }
        return EditorState.Editing(
            theme.getString("name"),
            draft.side,
            theme.look(draft.side),
            groups,
            draft.changed,
            TerminalStyle(graph.terminalFont.typeface, graph.settings.fontSize.toInt(), graph.settings.cursorStyle, false),
            draft.problem
        )
    }

    fun side(side: String) = draft.update { it.copy(side = side) }

    fun rename(name: String) = edit { JSONObject(it.toString()).put("name", name) }

    fun paint(spot: Spot, value: String) = edit { it.withColour(draft.value.side, spot, value) }

    private fun edit(change: (JSONObject) -> JSONObject) = draft.update {
        it.copy(theme = it.theme?.let(change), changed = true, problem = null)
    }

    fun save(done: () -> Unit) {
        val theme = draft.value.theme ?: return
        if (themeNameProblem(theme.getString("name")) != null) return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    graph.profiles.readTheme(graph.profiles.themeFile(theme.toString()))
                    graph.settings.change { settings ->
                        val themes = settings.getJSONArray("themes")
                        val kept = (0 until themes.length()).map { themes.getJSONObject(it) }
                            .map { if (it.getString("id") == id) theme else it }
                        settings.put("themes", JSONArray(kept))
                    }
                }
                done()
            } catch (failed: CoreException) {
                draft.update { it.copy(problem = failed.message) }
            }
        }
    }
}
