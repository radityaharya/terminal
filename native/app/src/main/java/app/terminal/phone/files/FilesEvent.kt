package app.terminal.phone.files

import uniffi.terminal_core.FileEntry

/** Everything that can be done on the file browser. */
internal sealed interface FilesEvent {
    data object Back : FilesEvent

    data object Refresh : FilesEvent

    /** Stops the upload or download that is going on. */
    data object CancelTransfer : FilesEvent

    data class Go(val path: String) : FilesEvent

    data class Open(val entry: FileEntry) : FilesEvent

    data class Toggle(val entry: FileEntry) : FilesEvent

    data object SelectAll : FilesEvent

    data object ClearSelection : FilesEvent

    data class Show(val sheet: FileSheet?) : FilesEvent

    data class SortedBy(val sort: SortBy) : FilesEvent

    data class Hidden(val shown: Boolean) : FilesEvent

    data class Find(val query: String?) : FilesEvent

    data object FindInside : FilesEvent

    data class Create(val name: String, val folder: Boolean) : FilesEvent

    data class Rename(val entry: FileEntry, val name: String) : FilesEvent

    data class Delete(val entries: List<FileEntry>) : FilesEvent

    data class Pick(val entries: List<FileEntry>, val move: Boolean) : FilesEvent

    data object PutHere : FilesEvent

    data object CancelPick : FilesEvent

    data class PathGiven(val sheet: FileSheet.PathInput, val path: String) : FilesEvent

    data class Compare(val old: FileEntry, val new: FileEntry) : FilesEvent

    data class CopyPath(val path: String) : FilesEvent

    /** Needs a place on the phone, which the screen asks for. */
    data class Download(val entries: List<FileEntry>) : FilesEvent

    /** Needs files from the phone, which the screen asks for. */
    data object Upload : FilesEvent

    data class Replace(val replace: Boolean) : FilesEvent
}
