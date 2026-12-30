package app.terminal.phone.files

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Segmented
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Clipboard
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.FileDiff
import com.composables.icons.lucide.FilePlus
import com.composables.icons.lucide.FolderInput
import com.composables.icons.lucide.FolderPlus
import com.composables.icons.lucide.ListChecks
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.TextCursorInput
import com.composables.icons.lucide.Trash2
import com.composables.icons.lucide.Upload

@Composable
internal fun FilesSheet(sheet: FileSheet, state: BrowserState, onEvent: (FilesEvent) -> Unit) {
    val close = { onEvent(FilesEvent.Show(null)) }
    when (sheet) {
        FileSheet.Add -> Sheet(close, "Add to this folder") {
            Group {
                Choice(Lucide.Upload, "Upload from this phone", divider = false) { onEvent(FilesEvent.Upload) }
                Choice(Lucide.FilePlus, "New file") { onEvent(FilesEvent.Show(FileSheet.NewItem(folder = false))) }
                Choice(Lucide.FolderPlus, "New folder") { onEvent(FilesEvent.Show(FileSheet.NewItem(folder = true))) }
            }
        }

        FileSheet.View -> ViewSheet(state, onEvent, close)

        is FileSheet.Actions -> ActionsSheet(sheet, onEvent, close)

        is FileSheet.NewItem -> NewItemSheet(sheet.folder, state.folder, onEvent, close)

        is FileSheet.Rename -> RenameSheet(sheet.entry, onEvent, close)

        is FileSheet.PathInput -> PathSheet(sheet, onEvent, close)

        is FileSheet.Delete -> DeleteConfirm(sheet, onEvent, close)

        is FileSheet.Replace -> ReplaceSheet(sheet.names, onEvent, close)

        is FileSheet.Message -> Sheet(close, sheet.title) {
            Text(sheet.text, Modifier.padding(horizontal = 4.dp), style = Type.body, color = colors.foreground)
            val download = sheet.download
            if (download != null) {
                ActionButton("Download instead", { onEvent(FilesEvent.Download(listOf(download))) }, Modifier.fillMaxWidth())
            }
            ActionButton("Close", close, Modifier.fillMaxWidth(), ButtonKind.Outline)
        }
    }
}

/** A line of a menu. */
@Composable
private fun Choice(icon: ImageVector, label: String, divider: Boolean = true, tint: Color = colors.foreground, onClick: () -> Unit) {
    ListRow(label, icon = icon, divider = divider, iconTint = tint, onClick = onClick, trailing = {})
}

@Composable
private fun ViewSheet(state: BrowserState, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    Sheet(close, "View") {
        Text("Sort by", style = Type.label, color = colors.mutedForeground)
        Segmented(SortBy.entries.map { it.name to it.label }, state.sort.name) { onEvent(FilesEvent.SortedBy(SortBy.valueOf(it))) }
        Group {
            ListRow("Show hidden files", divider = false, onClick = { onEvent(FilesEvent.Hidden(!state.hidden)) }, trailing = {
                Switch(
                    state.hidden,
                    { onEvent(FilesEvent.Hidden(it)) },
                    colors = SwitchDefaults.colors(checkedTrackColor = colors.primary)
                )
            })
        }
        Group {
            Choice(Lucide.TextCursorInput, "Go to a path", divider = false) {
                onEvent(FilesEvent.Show(FileSheet.PathInput(PathPurpose.GoTo, state.folder)))
            }
            Choice(Lucide.ListChecks, "Select all") {
                onEvent(FilesEvent.Show(null))
                onEvent(FilesEvent.SelectAll)
            }
            Choice(Lucide.RefreshCw, "Refresh") {
                onEvent(FilesEvent.Show(null))
                onEvent(FilesEvent.Refresh)
            }
        }
    }
}

@Composable
private fun ActionsSheet(sheet: FileSheet.Actions, onEvent: (FilesEvent) -> Unit, close: () -> Unit) {
    val entry = sheet.entry
    val one = listOf(entry)
    Sheet(close, shownName(entry.name), shownName(entry.path)) {
        Group {
            if (!entry.folder) Choice(Lucide.Download, "Download", divider = false) { onEvent(FilesEvent.Download(one)) }
            Choice(Lucide.Pencil, "Rename", divider = !entry.folder) { onEvent(FilesEvent.Show(FileSheet.Rename(entry))) }
            Choice(Lucide.FolderInput, "Move") { onEvent(FilesEvent.Pick(one, move = true)) }
            Choice(Lucide.Copy, "Copy") { onEvent(FilesEvent.Pick(one, move = false)) }
            if (!entry.folder) {
                Choice(Lucide.FileDiff, "Compare with…") {
                    onEvent(FilesEvent.Show(FileSheet.PathInput(PathPurpose.CompareWith, entry.path, one)))
                }
            }
            Choice(Lucide.Clipboard, "Copy path") { onEvent(FilesEvent.CopyPath(entry.path)) }
        }
        Group {
            Choice(Lucide.Trash2, "Delete…", divider = false, tint = colors.destructive) {
                onEvent(FilesEvent.Show(FileSheet.Delete(one)))
            }
        }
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
    Confirm(title, detail, "Delete", close, icon = Lucide.Trash2) {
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
