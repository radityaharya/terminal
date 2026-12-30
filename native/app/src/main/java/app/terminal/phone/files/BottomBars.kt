package app.terminal.phone.files

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.FileDiff
import com.composables.icons.lucide.FolderInput
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Trash2
import com.composables.icons.lucide.X
import uniffi.terminal_core.FileEntry

/** The gap between the parts of a bottom bar. */
private val BarSpacing = Arrangement.spacedBy(8.dp)

/** What is going on, in words, above whatever else is at the bottom, with Cancel for a transfer. */
@Composable
internal fun BusyStrip(busy: Busy, onCancel: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(colors.panel)) {
        val bar = Modifier.fillMaxWidth()
        if (busy.progress == null) {
            LinearProgressIndicator(bar, color = colors.foreground, trackColor = colors.muted)
        } else {
            LinearProgressIndicator({ busy.progress }, bar, color = colors.foreground, trackColor = colors.muted, drawStopIndicator = {})
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 8.dp),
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
            if (busy.cancellable) ActionButton("Cancel", onCancel, kind = ButtonKind.Outline)
        }
    }
}

/** What can be done with the selection, under the thumb. */
@Composable
internal fun SelectionActions(selection: List<FileEntry>, onEvent: (FilesEvent) -> Unit) {
    val one = selection.singleOrNull()
    val pair = selection.takeIf { it.size == 2 && it.none(FileEntry::folder) }
    Column(Modifier.background(colors.panel)) {
        HorizontalDivider(color = colors.border)
        Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            val cell = Modifier.weight(1f)
            BarAction(Lucide.Download, "Download", cell, enabled = selection.any { !it.folder }) {
                onEvent(FilesEvent.Download(selection))
            }
            BarAction(Lucide.FolderInput, "Move", cell) { onEvent(FilesEvent.Pick(selection, move = true)) }
            BarAction(Lucide.Copy, "Copy", cell) { onEvent(FilesEvent.Pick(selection, move = false)) }
            if (one != null) BarAction(Lucide.Pencil, "Rename", cell) { onEvent(FilesEvent.Show(FileSheet.Rename(one))) }
            if (pair != null) BarAction(Lucide.FileDiff, "Compare", cell) { onEvent(FilesEvent.Compare(pair[0], pair[1])) }
            BarAction(Lucide.Trash2, "Delete", cell, destructive = true) { onEvent(FilesEvent.Show(FileSheet.Delete(selection))) }
        }
    }
}

@Composable
private fun BarAction(
    icon: ImageVector,
    label: String,
    modifier: Modifier,
    enabled: Boolean = true,
    destructive: Boolean = false,
    onClick: () -> Unit
) {
    val ink = when {
        !enabled -> colors.input
        destructive -> colors.destructive
        else -> colors.foreground
    }
    Column(
        modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick).heightIn(min = 60.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)
    ) {
        Icon(icon, null, Modifier.size(22.dp), tint = ink)
        Text(label, style = Type.tiny, color = ink, maxLines = 1)
    }
}

/** Things on their way: go to the folder they belong in, then put them there. */
@Composable
internal fun PickingBar(picking: Picking, folder: String, onEvent: (FilesEvent) -> Unit) {
    val verb = if (picking.move) "Move" else "Copy"
    val what = picking.entries.singleOrNull()?.name?.let(::shownName) ?: "${picking.entries.size} items"
    Column(Modifier.background(colors.panel)) {
        HorizontalDivider(color = colors.border)
        Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 12.dp), verticalArrangement = BarSpacing) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f).padding(top = 8.dp)) {
                    Text(
                        "$verb $what",
                        style = Type.strong,
                        color = colors.foreground,
                        maxLines = 1,
                        overflow = TextOverflow.MiddleEllipsis
                    )
                    Text("Open the folder it goes in.", style = Type.small, color = colors.mutedForeground)
                }
                IconAction(Lucide.X, "Cancel", { onEvent(FilesEvent.CancelPick) })
            }
            Row(horizontalArrangement = BarSpacing) {
                val purpose = if (picking.move) PathPurpose.MoveTo else PathPurpose.CopyTo
                val one = picking.entries.singleOrNull()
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
}
