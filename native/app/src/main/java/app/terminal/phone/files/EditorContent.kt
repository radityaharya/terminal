package app.terminal.phone.files

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.TitleBar
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Eye
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Undo2
import com.composables.icons.lucide.WrapText

internal class EditorActions(
    val back: () -> Unit = {},
    val save: () -> Unit = {},
    val edit: () -> Unit = {},
    val togglePreview: () -> Unit = {},
    val toggleWrap: () -> Unit = {},
    val stay: () -> Unit = {},
    val discard: () -> Unit = {},
    val saveAndClose: () -> Unit = {},
    val reload: () -> Unit = {},
    val copyText: () -> Unit = {},
    val dismissConflict: () -> Unit = {}
)

/** A text file, full height: typed in, read when it is big, or previewed when it is Markdown. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun EditorContent(
    state: EditorState,
    text: TextFieldState,
    dirty: Boolean,
    actions: EditorActions,
    keyboard: Boolean = WindowInsets.isImeVisible
) {
    Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
        EditorBar(state, text, dirty, actions)
        HorizontalDivider(color = colors.border)
        (state.save as? SaveState.Failed)?.let { Box(Modifier.padding(16.dp, 8.dp)) { Notice(it.message, retry = actions.save) } }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val highlighter = rememberHighlighter(state.name)
            when {
                state.preview -> Preview(text.text.toString())
                state.reading -> CodeView(remember(state.saved) { text.text.toString() }, highlighter, state.wrap)
                else -> CodeEditor(text, highlighter, state.wrap)
            }
        }
        if (keyboard && !state.reading && !state.preview) {
            HorizontalDivider(color = colors.border)
            CodeKeyBar { text.press(it) }
        }
        if (state.reading && !state.preview) {
            HorizontalDivider(color = colors.border)
            Row(Modifier.fillMaxWidth().padding(16.dp, 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "A big file, opened for reading. Typing in it may be slow.",
                    Modifier.weight(1f).padding(end = 12.dp),
                    style = Type.small,
                    color = colors.mutedForeground
                )
                ActionButton("Edit", actions.edit, kind = ButtonKind.Outline, icon = Lucide.Pencil)
            }
        }
    }
    if (state.save == SaveState.Conflict) ConflictSheet(actions)
    if (state.askLeave) LeaveSheet(state.name, actions)
}

@Composable
private fun EditorBar(state: EditorState, text: TextFieldState, dirty: Boolean, actions: EditorActions) {
    val status = when {
        state.save == SaveState.Saving -> "Saving…"
        dirty -> "● Unsaved changes"
        state.save == SaveState.Saved -> "Saved"
        else -> shownName(parentPath(state.path))
    }
    TitleBar(shownName(state.name), actions.back, status) {
        val typing = !state.reading && !state.preview
        if (typing && text.undoState.canUndo) IconAction(Lucide.Undo2, "Undo", { text.undoState.undo() })
        if (state.markdown) {
            if (state.preview) {
                IconAction(Lucide.Pencil, "Edit", actions.togglePreview)
            } else {
                IconAction(Lucide.Eye, "Preview", actions.togglePreview)
            }
        }
        if (!state.preview) {
            val tint = if (state.wrap) colors.foreground else colors.mutedForeground
            val label = if (state.wrap) "Stop wrapping lines" else "Wrap lines"
            IconAction(Lucide.WrapText, label, actions.toggleWrap, tint)
        }
        if (!state.reading && (!state.preview || dirty)) {
            ActionButton(
                "Save",
                actions.save,
                Modifier.padding(start = 4.dp, end = 8.dp),
                enabled = dirty && state.save != SaveState.Saving
            )
        }
    }
}

@Composable
private fun Preview(source: String) {
    val blocks = remember(source) { markdownBlocks(source) }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp)) {
        items(blocks) { Box(Modifier.padding(bottom = 10.dp)) { MarkdownPart(it) } }
    }
}

@Composable
private fun ConflictSheet(actions: EditorActions) {
    Sheet(
        actions.dismissConflict,
        "Changed on the server",
        "Another program saved this file after you opened it, so nothing was written. Copy your text first if you want to keep it."
    ) {
        ActionButton("Copy my text", actions.copyText, Modifier.fillMaxWidth(), ButtonKind.Secondary)
        ActionButton("Reload and lose my edits", actions.reload, Modifier.fillMaxWidth(), ButtonKind.Destructive)
        ActionButton("Keep editing", actions.dismissConflict, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun LeaveSheet(name: String, actions: EditorActions) {
    Sheet(actions.stay, "Save your changes?", "${shownName(name)} has edits that aren’t on the server yet.") {
        ActionButton("Save and close", actions.saveAndClose, Modifier.fillMaxWidth())
        ActionButton("Discard changes", actions.discard, Modifier.fillMaxWidth(), ButtonKind.Destructive)
        ActionButton("Keep editing", actions.stay, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
