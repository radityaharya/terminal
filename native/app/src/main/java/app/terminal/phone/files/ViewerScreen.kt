package app.terminal.phone.files

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.TitleBar

/** The file or comparison that covers the browser. */
@Composable
internal fun ViewerScreen(viewer: Viewer, model: FilesViewModel) {
    val close = model.viewer::close
    val leave = {
        close()
        model.refresh()
    }
    if (viewer !is Viewer.Text) BackHandler(onBack = close)
    Screen("Files", scroll = false, header = false) {
        when (viewer) {
            is Viewer.Opening -> OpeningContent(viewer.name, close)
            is Viewer.Picture -> PictureContent(viewer.name, viewer.image, close)
            is Viewer.Pdf -> PdfContent(viewer.name, viewer.bytes, close)
            is Viewer.Compare -> CompareContent(viewer, close)
            is Viewer.Text -> TextViewer(viewer.editor, leave)
        }
    }
}

@Composable
private fun TextViewer(editor: EditorSession, onClose: () -> Unit) {
    val state by editor.state.collectAsStateWithLifecycle()
    val dirty by remember(editor, state.saved) { derivedStateOf { !editor.text.text.contentEquals(state.saved) } }
    val graph = LocalGraph.current
    val back = { if (editor.dirty) editor.askLeave(true) else onClose() }
    BackHandler(onBack = back)
    EditorContent(
        state = state,
        text = editor.text,
        dirty = dirty,
        actions = EditorActions(
            back = back,
            save = { editor.save() },
            edit = editor::edit,
            togglePreview = editor::togglePreview,
            toggleWrap = editor::toggleWrap,
            stay = { editor.askLeave(false) },
            discard = onClose,
            saveAndClose = { editor.save(onClose) },
            reload = editor::reload,
            copyText = { graph.copy(editor.text.text.toString()) },
            dismissConflict = editor::dismissConflict
        )
    )
}

/** A file that is being read. Back leaves it. */
@Composable
internal fun OpeningContent(name: String, onBack: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TitleBar(shownName(name), onBack)
        Loading("Opening ${shownName(name)}…")
    }
}
