package app.terminal.phone.files

import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.ui.text.TextRange
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.Opened
import uniffi.terminal_core.SaveOutcome

/** Longer files open for reading, since a phone types slowly into them. */
private const val EDIT_AT_ONCE = 100_000

internal sealed interface SaveState {
    data object Untouched : SaveState

    data object Saving : SaveState

    data object Saved : SaveState

    data class Failed(val message: String) : SaveState

    /** Another program changed the file, so nothing was written. */
    data object Conflict : SaveState
}

internal data class EditorState(
    val name: String,
    val path: String,
    /** The text as the server has it. */
    val saved: String,
    val save: SaveState = SaveState.Untouched,
    val reading: Boolean = false,
    val preview: Boolean = false,
    val wrap: Boolean = true,
    val askLeave: Boolean = false
) {
    val markdown get() = name.endsWith(".md", ignoreCase = true) || name.endsWith(".markdown", ignoreCase = true)
}

/** One text file that is open. It saves only over the version it was read with. */
internal class EditorSession(
    private val scope: CoroutineScope,
    private val remote: Remote,
    private val memory: FilesMemory,
    path: String,
    text: String,
    private var version: String
) {
    val text = TextFieldState(text, initialSelection = TextRange.Zero)
    private val mutable = MutableStateFlow(
        EditorState(nameOf(path), path, saved = text, reading = text.length > EDIT_AT_ONCE, wrap = memory.wrap).let {
            it.copy(preview = it.markdown)
        }
    )
    val state = mutable.asStateFlow()

    val dirty get() = !text.text.contentEquals(mutable.value.saved)

    fun edit() = mutable.update { it.copy(reading = false, preview = false) }

    fun togglePreview() = mutable.update { it.copy(preview = !it.preview) }

    fun toggleWrap() {
        memory.wrap = !mutable.value.wrap
        mutable.update { it.copy(wrap = memory.wrap) }
    }

    fun askLeave(ask: Boolean) = mutable.update { it.copy(askLeave = ask) }

    fun dismissConflict() = mutable.update { it.copy(save = SaveState.Untouched) }

    fun save(then: () -> Unit = {}) {
        mutable.update { it.copy(askLeave = false) }
        val now = mutable.value
        if (now.save == SaveState.Saving) return
        val sent = text.text.toString()
        mutable.update { it.copy(save = SaveState.Saving) }
        scope.launch {
            try {
                when (val result = remote { saveFile(now.path, sent, version) }) {
                    is SaveOutcome.Done -> {
                        version = result.version
                        mutable.update { it.copy(saved = sent, save = SaveState.Saved) }
                        then()
                    }

                    SaveOutcome.Changed -> mutable.update { it.copy(save = SaveState.Conflict) }

                    SaveOutcome.Gone -> failed("This file is no longer there, so nothing was saved.")
                }
            } catch (problem: CoreException) {
                failed(problemText(problem, "save ${now.name}"))
            }
        }
    }

    /** Takes the server’s version, and drops the edits made here. */
    fun reload() {
        val path = mutable.value.path
        scope.launch {
            try {
                val opened = remote { openFile(path) }
                if (opened is Opened.Text) {
                    version = opened.version
                    text.edit { replace(0, length, opened.text) }
                    mutable.update { it.copy(saved = opened.text, save = SaveState.Untouched) }
                } else {
                    failed("The file isn’t readable text any more.")
                }
            } catch (problem: CoreException) {
                failed(problemText(problem, "reload the file"))
            }
        }
    }

    private fun failed(why: String) = mutable.update { it.copy(save = SaveState.Failed(why)) }
}
