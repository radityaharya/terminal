package app.terminal.phone.files

import app.terminal.phone.ui.Toasts
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.FileEntry

/** Creating, renaming, moving, copying and deleting. */
internal class FileChanges(
    private val scope: CoroutineScope,
    private val remote: Remote,
    private val state: MutableStateFlow<BrowserState>,
    private val changed: () -> Unit,
    private val viewer: Viewers
) {
    fun on(event: FilesEvent) {
        when (event) {
            is FilesEvent.Create -> create(event.name.trim(), event.folder)

            is FilesEvent.Rename -> rename(event.entry, event.name.trim())

            is FilesEvent.Delete -> delete(event.entries)

            is FilesEvent.Pick -> state.update {
                it.copy(picking = Picking(event.entries, event.move), selected = emptySet(), sheet = null, search = null)
            }

            FilesEvent.PutHere -> putHere()

            FilesEvent.CancelPick -> state.update { it.copy(picking = null) }

            is FilesEvent.Compare -> {
                state.update { it.copy(selected = emptySet()) }
                viewer.compare(event.old.path, event.new.path)
            }

            else -> Unit
        }
    }

    private fun create(name: String, folder: Boolean) {
        val path = childPath(state.value.folder, name)
        work("Creating $name…", "create $name") {
            val made = remote { if (folder) createFolder(path) else createFile(path) }
            when {
                !made -> say("Name already taken", "Something called $name is already there.")
                !folder -> viewer.openText(path)
            }
        }
    }

    private fun rename(entry: FileEntry, name: String) {
        val to = childPath(parentPath(entry.path), name)
        work("Renaming ${entry.name}…", "rename ${entry.name}") {
            if (remote { renameFile(entry.path, to) }) {
                Toasts.show("Renamed to $name")
            } else {
                say("Name already taken", "Something called $name is already there.")
            }
        }
    }

    private fun delete(entries: List<FileEntry>) {
        val what = if (entries.size == 1) entries.first().name else "${entries.size} items"
        work("Deleting $what…", "delete $what") {
            for (entry in entries) remote { deleteFile(entry.path) }
            Toasts.show("Deleted $what")
        }
    }

    /** Moves or copies what was picked into the folder on screen. A copy next to its source gets a new name. */
    private fun putHere() {
        val now = state.value
        val picking = now.picking ?: return
        val taken = (now.listing as? Listing.Filled)?.entries.orEmpty().map { it.name }.toMutableSet()
        val targets = picking.entries.map { entry ->
            val beside = parentPath(entry.path) == now.folder
            val name = if (beside && !picking.move) copyName(entry.name, entry.folder, taken) else entry.name
            taken += name
            entry to childPath(now.folder, name)
        }
        put(targets, picking.move)
    }

    /** Moves or copies to a path that was typed: the new path of one entry, or the folder for several. */
    fun putAt(sheet: FileSheet.PathInput, path: String) {
        val move = sheet.purpose == PathPurpose.MoveTo
        val one = sheet.entries.singleOrNull()
        val targets = if (one != null) listOf(one to path) else sheet.entries.map { it to childPath(path, it.name) }
        put(targets, move)
    }

    private fun put(targets: List<Pair<FileEntry, String>>, move: Boolean) {
        val what = targets.singleOrNull()?.first?.name ?: "${targets.size} items"
        val doing = if (move) "Moving" else "Copying"
        state.update { it.copy(picking = null) }
        work("$doing $what…", "${if (move) "move" else "copy"} $what") {
            val skipped = targets.filterNot { (entry, to) ->
                remote { if (move) renameFile(entry.path, to) else copyFile(entry.path, to) }
            }
            if (skipped.isEmpty()) {
                Toasts.show("${if (move) "Moved" else "Copied"} $what")
            } else {
                say("Name already taken", "Already there, so left as it was: ${skipped.joinToString { it.first.name }}.")
            }
        }
    }

    private fun say(title: String, text: String) = state.update { it.copy(sheet = FileSheet.Message(title, text)) }

    /** Runs a change with its progress in words, says why it failed, and reads the folder again. */
    private fun work(progress: String, what: String, change: suspend () -> Unit) {
        // What was found by name is out of date once something changes.
        state.update { it.copy(busy = Busy(progress), sheet = null, selected = emptySet(), search = null) }
        scope.launch {
            try {
                change()
            } catch (failed: CoreException) {
                say("That didn’t work", problemText(failed, what))
            } finally {
                state.update { it.copy(busy = null) }
                changed()
            }
        }
    }
}
