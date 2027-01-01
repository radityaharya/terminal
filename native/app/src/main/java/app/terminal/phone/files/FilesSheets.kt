package app.terminal.phone.files

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Choices
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.Upload

@Composable
internal fun FilesSheet(sheet: FileSheet, state: BrowserState, onEvent: (FilesEvent) -> Unit) {
    val close = { onEvent(FilesEvent.Show(null)) }
    when (sheet) {
        FileSheet.Add -> Sheet(close, "Add to this folder") {
            Words(
                listOf(
                    Word("Upload", main = true) { onEvent(FilesEvent.Upload) },
                    Word("New file") { onEvent(FilesEvent.Show(FileSheet.NewItem(folder = false))) },
                    Word("New folder") { onEvent(FilesEvent.Show(FileSheet.NewItem(folder = true))) }
                )
            )
        }

        FileSheet.View -> ViewSheet(state, onEvent, close)

        is FileSheet.NewItem -> NewItemSheet(sheet.folder, state.folder, onEvent, close)

        is FileSheet.Rename -> RenameSheet(sheet.entry, onEvent, close)

        is FileSheet.PathInput -> PathSheet(sheet, onEvent, close)

        is FileSheet.Delete -> DeleteConfirm(sheet, onEvent, close)

        is FileSheet.Replace -> ReplaceSheet(sheet.names, onEvent, close)

        is FileSheet.Message -> Sheet(close, sheet.title) {
            Text(sheet.text, style = Type.body, color = colors.foreground)
            val download = sheet.download
            if (download != null) {
                ActionButton("Download instead", { onEvent(FilesEvent.Download(listOf(download))) }, Modifier.fillMaxWidth())
            }
            ActionButton("Close", close, Modifier.fillMaxWidth(), ButtonKind.Outline)
        }
    }
}

@Composable
private fun ViewSheet(state: BrowserState, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    Sheet(close, "Sort by") {
        Choices(SortBy.entries.map { it.name to it.label }, state.sort.name) { onEvent(FilesEvent.SortedBy(SortBy.valueOf(it))) }
        Words(
            listOf(
                Word(if (state.hidden) "Hide hidden files" else "Show hidden files") { onEvent(FilesEvent.Hidden(!state.hidden)) },
                Word("Go to a path") { onEvent(FilesEvent.Show(FileSheet.PathInput(PathPurpose.GoTo, state.folder))) },
                Word("Select all") {
                    close()
                    onEvent(FilesEvent.SelectAll)
                },
                Word("Refresh") {
                    close()
                    onEvent(FilesEvent.Refresh)
                }
            ),
            quiet = true
        )
    }
}

@Composable
private fun DeleteConfirm(sheet: FileSheet.Delete, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    val entries = sheet.entries
    val one = entries.singleOrNull()
    val names = entries.take(5).joinToString("\n") { "• " + shortened(shownName(it.name)) }
    val more = if (entries.size > 5) "\nand ${entries.size - 5} more" else ""
    val folders = if (entries.any { it.folder }) " A folder is only deleted when it is empty." else ""
    val detail = if (one != null) {
        "It is removed from the server for good.$folders"
    } else {
        "$names$more\n\nThey are removed from the server for good.$folders"
    }
    val title = if (one != null) "Delete ${shownName(one.name)}?" else "Delete ${entries.size} items?"
    val haptics = LocalHapticFeedback.current
    Confirm(title, detail, "Delete", close) {
        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
        onEvent(FilesEvent.Delete(entries))
    }
}

/** A name cut in the middle to fit one line of a sheet, so that its ending still shows. */
private fun shortened(name: String) = if (name.length <= 34) name else name.take(18) + "…" + name.takeLast(14)

@Composable
private fun ReplaceSheet(names: List<String>, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    val one = names.singleOrNull()
    val title = if (one != null) "Replace $one?" else "Replace ${names.size} files?"
    val detail = if (one != null) {
        "This folder already has a file with that name."
    } else {
        "This folder already has: ${names.joinToString()}."
    }
    Sheet(close, title, detail) {
        ActionButton("Replace", { onEvent(FilesEvent.Replace(true)) }, Modifier.fillMaxWidth(), ButtonKind.Destructive)
        ActionButton("Keep what is there", { onEvent(FilesEvent.Replace(false)) }, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
