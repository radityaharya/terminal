package app.terminal.phone.settings

import android.net.Uri
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.terminal.phone.AppGraph
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class SettingsState(
    /** Null until they are counted. */
    val keys: Int? = null,
    val sync: String = "Off",
    val syncTrouble: Boolean = false,
    val theme: String = "",
    /** `jetbrains`, `system` or `own`. */
    val font: String = "jetbrains",
    val hasOwnFont: Boolean = false,
    val bold: Boolean = false,
    val style: TerminalStyle,
    val scrollback: Int = 10_000,
    /** `system`, `light` or `dark`. */
    val appearance: String = "system",
    val fontProblem: String? = null
)

private data class Own(val keys: Int? = null, val fontProblem: String? = null, val licence: String? = null)

class SettingsViewModel(private val graph: AppGraph) : ViewModel() {
    private val own = MutableStateFlow(Own())

    // One at a time, so that two quick presses can't save over each other.
    private val writes = Dispatchers.IO.limitedParallelism(1)

    val state = combine(snapshotFlow { saved() }, own) { saved, own -> saved.with(own) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), saved().with(own.value))

    val licence = MutableStateFlow<String?>(null)

    private fun saved() = SettingsState(
        sync = graph.sync.summary,
        syncTrouble = graph.sync.on && graph.sync.trouble != null,
        theme = graph.settings.theme.getString("name"),
        font = graph.terminalFont.family,
        hasOwnFont = graph.terminalFont.hasOwn,
        bold = graph.terminalFont.bold,
        style = TerminalStyle(
            graph.terminalFont.typeface,
            graph.settings.fontSize.toInt(),
            graph.settings.cursorStyle,
            graph.settings.cursorBlink
        ),
        scrollback = graph.settings.scrollback,
        appearance = graph.settings.appearance
    )

    private fun SettingsState.with(own: Own) = copy(keys = own.keys, fontProblem = own.fontProblem)

    /** Keys may have been added or deleted since the screen was last up. */
    fun refresh() {
        viewModelScope.launch {
            val count = withContext(Dispatchers.IO) { graph.profiles.keys().size }
            own.update { it.copy(keys = count) }
        }
    }

    fun set(key: String, value: Any) {
        viewModelScope.launch(writes) { saving { graph.settings.set(key, value) } }
    }

    fun setFont(family: String, bold: Boolean) {
        graph.terminalFont.use(family, bold)
        own.update { it.copy(fontProblem = null) }
    }

    fun takeFont(uri: Uri) {
        viewModelScope.launch {
            val good = withContext(Dispatchers.IO) { graph.terminalFont.take(uri) }
            own.update { it.copy(fontProblem = if (good) null else "That file isn’t a font. Choose a .ttf or .otf file.") }
        }
    }

    fun showLicence(read: () -> String) {
        viewModelScope.launch { licence.value = withContext(Dispatchers.IO) { read() } }
    }

    fun hideLicence() {
        licence.value = null
    }
}
