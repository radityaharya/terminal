package app.terminal.phone.files

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Eye
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Save
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.Connection
import uniffi.terminal_core.SaveOutcome

/**
 * A text file, full height, in a monospace field. Save writes it only if the file on the server
 * still has the version it was read with; otherwise the person is asked whether to reload it.
 */
@Composable
internal fun Editor(connection: Connection, document: Document, onClose: () -> Unit, onReload: () -> Unit) {
    val scope = rememberCoroutineScope()
    var text by remember(document) { mutableStateOf(document.text) }
    var saved by remember(document) { mutableStateOf(document.text) }
    var version by remember(document) { mutableStateOf(document.version) }
    var saving by remember(document) { mutableStateOf(false) }
    var status by remember(document) { mutableStateOf<String?>(null) }
    var changedOnServer by remember(document) { mutableStateOf(false) }
    var askLeave by remember(document) { mutableStateOf(false) }
    val dirty = text != saved
    val markdown = document.name.endsWith(".md", ignoreCase = true) || document.name.endsWith(".markdown", ignoreCase = true)
    var preview by remember(document) { mutableStateOf(markdown) }
    val look = colors
    val highlight = remember(document.name, look) { highlighting(document.name, look) }

    fun save() {
        val sent = text
        val sentVersion = version
        saving = true
        status = null
        scope.launch {
            try {
                when (val result = withContext(Dispatchers.IO) { connection.saveFile(document.path, sent, sentVersion) }) {
                    is SaveOutcome.Done -> {
                        saved = sent
                        version = result.version
                        status = "Saved."
                    }

                    is SaveOutcome.Changed -> changedOnServer = true

                    is SaveOutcome.Gone -> status = "This file is no longer there, so nothing was saved."
                }
            } catch (failed: Exception) {
                status = failed.message ?: "Couldn’t save. Nothing was written."
            } finally {
                saving = false
            }
        }
    }

    fun close() {
        if (dirty) askLeave = true else onClose()
    }

    BackHandler(onBack = ::close)

    val line = status ?: if (dirty) "Unsaved changes" else "No unsaved changes"
    Column(Modifier.fillMaxSize()) {
        SubBar(title = document.name, onBack = ::close) {
            if (markdown) IconAction(if (preview) Lucide.Pencil else Lucide.Eye, if (preview) "Edit" else "Preview", { preview = !preview })
            IconButton(onClick = ::save, enabled = dirty && !saving) {
                Icon(Lucide.Save, "Save", Modifier.size(20.dp), tint = if (dirty && !saving) colors.foreground else colors.mutedForeground)
            }
        }
        Text(line, Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), style = Type.small, color = colors.mutedForeground)
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 4.dp, vertical = 8.dp)) {
            if (preview) {
                Markdown(text)
            } else {
                BasicTextField(
                    visualTransformation = highlight,
                    value = text,
                    onValueChange = { text = it },
                    modifier = Modifier.fillMaxWidth(),
                    textStyle = Type.mono.copy(color = colors.foreground),
                    cursorBrush = SolidColor(colors.foreground)
                )
            }
        }
    }

    if (changedOnServer) {
        Confirm(
            title = "Changed on the server",
            detail = "Another program saved this file after you opened it, so nothing was written. Reload it to see the server’s version. Your edits here will be lost.",
            action = "Reload and lose my edits",
            onDismiss = { changedOnServer = false },
            onConfirm = onReload
        )
    }
    if (askLeave) {
        Confirm(
            title = "Discard changes?",
            detail = "Your edits to ${document.name} aren’t saved.",
            action = "Discard",
            onDismiss = { askLeave = false },
            onConfirm = onClose
        )
    }
}
