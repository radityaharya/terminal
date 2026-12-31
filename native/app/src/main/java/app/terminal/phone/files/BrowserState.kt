package app.terminal.phone.files

import androidx.compose.foundation.layout.size
import androidx.compose.ui.geometry.Size
import uniffi.terminal_core.FileEntry

internal enum class SortBy(val label: String) {
    Name("Name"),
    Size("Size"),
    Date("Date")
}

/** Folders first; then by name from A, by size from the largest, or by date from the newest. */
internal fun arrange(entries: List<FileEntry>, by: SortBy, hidden: Boolean): List<FileEntry> {
    val byName = compareBy<FileEntry, String>(String.CASE_INSENSITIVE_ORDER) { it.name }
    val order = when (by) {
        SortBy.Name -> byName
        SortBy.Size -> compareByDescending<FileEntry> { if (it.folder) 0uL else it.size }.then(byName)
        SortBy.Date -> compareByDescending<FileEntry> { it.modified }.then(byName)
    }
    val seen = if (hidden) entries else entries.filterNot { it.name.startsWith(".") }
    return seen.sortedWith(compareByDescending<FileEntry> { it.folder }.then(order))
}

/** What is in the folder on screen. */
internal sealed interface Listing {
    data class Loading(val what: String) : Listing

    data class Failed(val message: String) : Listing

    /** `problem` is why a refresh failed; what was read before stays. */
    data class Filled(val entries: List<FileEntry>, val refreshing: Boolean = false, val problem: String? = null) : Listing
}

/** Finding by name: the folder on screen is filtered at once, and folders inside it on request. */
internal data class Search(val query: String = "", val deep: Deep = Deep.None) {
    sealed interface Deep {
        data object None : Deep

        data object Looking : Deep

        data class Found(val entries: List<FileEntry>) : Deep

        data class Failed(val message: String) : Deep
    }
}

/** An upload, download or change that is going on. `progress` is null when it can't be measured. */
internal data class Busy(val text: String, val progress: Float? = null, val cancellable: Boolean = false)

/** Entries waiting to be moved or copied into the folder the person goes to. */
internal data class Picking(val entries: List<FileEntry>, val move: Boolean)

internal enum class PathPurpose { GoTo, MoveTo, CopyTo, CompareWith }

/** The sheet over the list, one at a time. */
internal sealed interface FileSheet {
    data object Add : FileSheet

    data object View : FileSheet

    data class NewItem(val folder: Boolean) : FileSheet

    data class Rename(val entry: FileEntry) : FileSheet

    data class Delete(val entries: List<FileEntry>) : FileSheet

    data class PathInput(val purpose: PathPurpose, val start: String, val entries: List<FileEntry> = emptyList()) : FileSheet

    data class Replace(val names: List<String>) : FileSheet

    /** Something that couldn’t be done. `download` offers the file instead of showing it. */
    data class Message(val title: String, val text: String, val download: FileEntry? = null) : FileSheet
}

internal data class BrowserState(
    val server: String,
    val folder: String = "",
    val home: String = "",
    val listing: Listing = Listing.Loading("Connecting to $server…"),
    val sort: SortBy = SortBy.Name,
    val hidden: Boolean = false,
    /** Paths of the entries marked by a long press. */
    val selected: Set<String> = emptySet(),
    val search: Search? = null,
    val picking: Picking? = null,
    val busy: Busy? = null,
    val sheet: FileSheet? = null
) {
    /** The folder as it is listed. */
    val shown: List<FileEntry> by lazy {
        val all = (listing as? Listing.Filled)?.entries.orEmpty()
        val term = search?.query?.trim().orEmpty()
        val matching = if (term.isEmpty()) all else all.filter { it.name.contains(term, ignoreCase = true) }
        // What is looked for by name is found even when it is hidden.
        arrange(matching, sort, hidden || term.startsWith("."))
    }

    val hiddenCount: Int by lazy {
        if (hidden) 0 else (listing as? Listing.Filled)?.entries?.count { it.name.startsWith(".") } ?: 0
    }

    val selection: List<FileEntry> by lazy {
        val found = (search?.deep as? Search.Deep.Found)?.entries.orEmpty()
        (found + (listing as? Listing.Filled)?.entries.orEmpty()).distinctBy { it.path }.filter { it.path in selected }
    }

    /** Whether Back goes to the folder above rather than leaving the screen. */
    val canGoUp get() = folder.isNotEmpty() && folder != "/" && folder != home
}
