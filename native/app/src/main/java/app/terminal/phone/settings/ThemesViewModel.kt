package app.terminal.phone.settings

import android.content.Context
import android.net.Uri
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import app.terminal.phone.files.readUpTo
import app.terminal.phone.ui.Toasts
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import uniffi.terminal_core.CoreException

// A real theme file has about 3 KB.
private const val LARGEST_FILE = 65_536

data class ThemeItem(
    val id: String,
    val name: String,
    /** The one that comes with the app can be copied and exported, not changed. */
    val builtIn: Boolean,
    val inUse: Boolean,
    val dark: ThemeLook,
    val light: ThemeLook
)

data class ThemesState(val themes: List<ThemeItem>, val problem: String? = null)

class ThemesViewModel(private val graph: AppGraph) : ViewModel() {
    private val problem = MutableStateFlow<String?>(null)

    // Outlives the screen, so that Undo still works after going back.
    private val writes = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    val state = combine(snapshotFlow { items() }, problem, ::ThemesState)
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), ThemesState(items()))

    private fun items(): List<ThemeItem> {
        val inUse = graph.settings.theme.getString("id")
        return graph.settings.themes.mapIndexed { index, theme ->
            val id = theme.getString("id")
            ThemeItem(id, theme.getString("name"), index == 0, id == inUse, theme.look("dark"), theme.look("light"))
        }
    }

    private fun find(id: String) = graph.settings.themes.firstOrNull { it.getString("id") == id }

    fun use(id: String) {
        writes.launch { saving { graph.settings.set("theme", id) } }
    }

    /** A theme of one’s own to start from the colours in use. */
    fun create(then: (String) -> Unit) = add(graph.settings.theme, "New theme", then)

    fun copy(id: String, then: (String) -> Unit) {
        val theme = find(id) ?: return
        add(theme, "${theme.getString("name")} copy", then)
    }

    /** Saves a copy, takes it into use and hands over its id for the editor. */
    private fun add(theme: JSONObject, name: String, then: (String) -> Unit) {
        val copyId = UUID.randomUUID().toString()
        val copy = JSONObject(theme.toString()).put("id", copyId).put("name", name.take(60))
        viewModelScope.launch {
            val saved = withContext(writes.coroutineContext) {
                saving { graph.settings.saveThemes(graph.settings.ownThemes + copy, copyId) }
            }
            if (saved) then(copyId)
        }
    }

    /** Deletes at once. The toast puts it back where it was. */
    fun delete(id: String) {
        writes.launch {
            val own = graph.settings.ownThemes
            val place = own.indexOfFirst { it.getString("id") == id }
            if (place < 0) return@launch
            val theme = own[place]
            val wasInUse = graph.settings.theme.getString("id") == id
            val kept = own.filterIndexed { index, _ -> index != place }
            val deleted = saving { graph.settings.saveThemes(kept, if (wasInUse) "default" else graph.settings.theme.getString("id")) }
            if (!deleted) return@launch
            Toasts.show("Deleted ${theme.getString("name")}", "Undo") {
                writes.launch {
                    val now = graph.settings.ownThemes.toMutableList().apply { add(place.coerceAtMost(size), theme) }
                    saving { graph.settings.saveThemes(now, if (wasInUse) id else graph.settings.theme.getString("id")) }
                }
            }
        }
    }

    fun import(context: Context, uri: Uri) = file("Couldn’t read the file.") {
        val stream = context.contentResolver.openInputStream(uri) ?: throw IOException()
        val bytes = stream.use { it.readUpTo(LARGEST_FILE) }
        if (bytes == null) {
            problem.value = "That file is too large to be a theme."
            return@file
        }
        val id = UUID.randomUUID().toString()
        val theme = JSONObject(graph.profiles.readTheme(String(bytes))).put("id", id)
        graph.settings.saveThemes(graph.settings.ownThemes + theme, id)
        Toasts.show("Imported ${theme.getString("name")}")
    }

    fun export(context: Context, id: String, uri: Uri) = file("Couldn’t write the file.") {
        val theme = find(id) ?: return@file
        val out = context.contentResolver.openOutputStream(uri) ?: throw IOException()
        out.use { it.write(graph.profiles.themeFile(theme.toString()).toByteArray()) }
        Toasts.show("Theme exported")
    }

    /** A name for the exported file that every system takes. */
    fun fileName(id: String): String {
        val name = find(id)?.getString("name").orEmpty().lowercase().replace(Regex("[^\\p{L}\\p{N}_-]+"), "-").trim('-')
        return name.ifEmpty { "theme" } + ".json"
    }

    private fun file(failure: String, work: () -> Unit) {
        problem.value = null
        writes.launch {
            try {
                work()
            } catch (failed: CoreException) {
                problem.value = failed.message
            } catch (failed: IOException) {
                problem.value = failure
            } catch (denied: SecurityException) {
                problem.value = failure
            }
        }
    }
}
