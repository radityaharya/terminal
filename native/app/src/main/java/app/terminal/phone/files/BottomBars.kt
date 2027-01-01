package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.TextAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Download
import uniffi.terminal_core.FileEntry

/** The gap between the parts of a bottom bar. */
private val BarSpacing = Arrangement.spacedBy(8.dp)

/** What is going on, in words, above whatever else is at the bottom, with Cancel for a transfer. */
@Composable
internal fun BusyStrip(busy: Busy, onCancel: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(colors.background)) {
        val bar = Modifier.fillMaxWidth()
        if (busy.progress == null) {
            LinearProgressIndicator(bar, color = colors.foreground, trackColor = colors.muted)
        } else {
            LinearProgressIndicator({ busy.progress }, bar, color = colors.foreground, trackColor = colors.muted, drawStopIndicator = {})
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = 24.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = BarSpacing
        ) {
            Text(
                busy.text,
                Modifier.weight(1f),
                style = Type.label,
                color = colors.foreground,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis
            )
            if (busy.cancellable) TextAction("Cancel", onClick = onCancel)
        }
    }
}

/** What can be done with the selection, under the thumb. */
@Composable
internal fun SelectionActions(selection: List<FileEntry>, onEvent: (FilesEvent) -> Unit) {
    val one = selection.singleOrNull()
    val pair = selection.takeIf { it.size == 2 && it.none(FileEntry::folder) }
    BottomBar {
        Box(Modifier.padding(horizontal = 12.dp)) {
            Words(
                listOfNotNull(
                    Word("Download") { onEvent(FilesEvent.Download(selection)) }.takeIf { selection.any { !it.folder } },
                    Word("Move") { onEvent(FilesEvent.Pick(selection, move = true)) },
                    Word("Copy") { onEvent(FilesEvent.Pick(selection, move = false)) },
                    one?.let { Word("Rename") { onEvent(FilesEvent.Show(FileSheet.Rename(it))) } },
                    one?.let { Word("Copy path") { onEvent(FilesEvent.CopyPath(it.path)) } },
                    one?.takeUnless { it.folder }?.let {
                        Word("Compare") {
                            onEvent(FilesEvent.Show(FileSheet.PathInput(PathPurpose.CompareWith, it.path, selection)))
                        }
                    },
                    pair?.let { (old, new) -> Word("Compare") { onEvent(FilesEvent.Compare(old, new)) } },
                    Word("Delete", danger = true) { onEvent(FilesEvent.Show(FileSheet.Delete(selection))) }
                ),
                columns = 3
            )
        }
    }
}

/** Things on their way: go to the folder they belong in, then put them there. */
@Composable
internal fun PickingBar(picking: Picking, folder: String, onEvent: (FilesEvent) -> Unit) {
    val verb = if (picking.move) "Move" else "Copy"
    val one = picking.entries.singleOrNull()
    BottomBar {
        Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(
                    "$verb ${one?.name?.let(::shownName) ?: "${picking.entries.size} items"}",
                    style = Type.heading,
                    color = colors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.MiddleEllipsis
                )
                Text("Open the folder it goes in.", style = Type.small, color = colors.mutedForeground)
            }
            TextAction("Cancel") { onEvent(FilesEvent.CancelPick) }
        }
        Row(Modifier.padding(horizontal = 12.dp), BarSpacing) {
            val purpose = if (picking.move) PathPurpose.MoveTo else PathPurpose.CopyTo
            val start = if (one != null) childPath(folder, one.name) else folder
            ActionButton(
                "Type a path",
                { onEvent(FilesEvent.Show(FileSheet.PathInput(purpose, start, picking.entries))) },
                Modifier.weight(1f),
                ButtonKind.Outline
            )
            // Moving something to where it already is would do nothing.
            val pointless = picking.move && picking.entries.all { parentPath(it.path) == folder }
            ActionButton("$verb here", { onEvent(FilesEvent.PutHere) }, Modifier.weight(1f), enabled = !pointless)
        }
    }
}
