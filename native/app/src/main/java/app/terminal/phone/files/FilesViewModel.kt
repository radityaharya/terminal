package app.terminal.phone.files

import androidx.compose.foundation.lazy.LazyListState
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import uniffi.terminal_core.ConnectionInterface
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.FileEntry

/** Browsing the folders of one server. Changes, transfers and open files are in their own classes. */
internal class FilesViewModel(
    server: String,
    connect: () -> ConnectionInterface,
    private val memory: FilesMemory,
    private val copy: (String) -> Unit
) : ViewModel() {
    private val remote = Remote(connect)
    private val mutable = MutableStateFlow(BrowserState(server, sort = memory.sort, hidden = memory.hidden))
    val state = mutable.asStateFlow()

    /** What each folder held when last read, shown at once on the way back. */
    private val cache = mutableMapOf<String, List<FileEntry>>()
    private val scrolls = mutableMapOf<String, LazyListState>()
    private var reading: Job? = null
    private var looking: Job? = null

    val viewer = Viewers(viewModelScope, remote, memory, ::message)
    private val changes = FileChanges(viewModelScope, remote, mutable, { refresh() }, viewer)
    val transfers = Transfers(viewModelScope, remote, mutable) { refresh() }

    fun scrollOf(folder: String): LazyListState = scrolls.getOrPut(folder) { LazyListState() }

    fun on(event: FilesEvent) {
        when (event) {
            FilesEvent.Back -> back()

            FilesEvent.Refresh -> refresh(pulled = true)

            FilesEvent.CancelTransfer -> transfers.cancel()

            is FilesEvent.Go -> go(event.path)

            is FilesEvent.Open -> open(event.entry)

            is FilesEvent.Toggle -> toggle(event.entry.path)

            FilesEvent.SelectAll -> mutable.update { it.copy(selected = it.shown.map(FileEntry::path).toSet()) }

            FilesEvent.ClearSelection -> mutable.update { it.copy(selected = emptySet()) }

            is FilesEvent.Show -> mutable.update { it.copy(sheet = event.sheet) }

            is FilesEvent.SortedBy -> {
                memory.sort = event.sort
                mutable.update { it.copy(sort = event.sort) }
            }

            is FilesEvent.Hidden -> {
                memory.hidden = event.shown
                mutable.update { it.copy(hidden = event.shown) }
            }

            is FilesEvent.Find -> find(event.query)

            FilesEvent.FindInside -> findInside()

            is FilesEvent.CopyPath -> {
                copy(event.path)
                mutable.update { it.copy(selected = emptySet()) }
            }

            is FilesEvent.PathGiven -> pathGiven(event)

            else -> changes.on(event)
        }
    }

    private fun back() {
        val now = mutable.value
        when {
            now.selected.isNotEmpty() -> mutable.update { it.copy(selected = emptySet()) }
            now.search != null -> find(null)
            now.canGoUp -> go(parentPath(now.folder))
            now.picking != null -> mutable.update { it.copy(picking = null) }
        }
    }

    private fun toggle(path: String) = mutable.update {
        it.copy(selected = if (path in it.selected) it.selected - path else it.selected + path)
    }

    /** Shows `folder` from the cache at once, if it was read before, and reads it again. */
    fun go(folder: String) {
        looking?.cancel()
        val known = cache[folder]
        mutable.update {
            it.copy(
                folder = folder,
                listing = if (known != null) Listing.Filled(known) else Listing.Loading("Reading ${nameOf(folder)}…"),
                selected = emptySet(),
                search = null,
                sheet = null
            )
        }
        read(folder, pulled = false)
    }

    /** Reads the folder again without blanking it. Before the first folder, finds the home folder. */
    fun refresh(pulled: Boolean = false) {
        val now = mutable.value
        if (now.folder.isEmpty()) start() else read(now.folder, pulled)
    }

    fun start() {
        if (reading?.isActive == true) return
        mutable.update { it.copy(listing = Listing.Loading("Connecting to ${it.server}…")) }
        reading = viewModelScope.launch {
            try {
                val home = remote { homeFolder() }
                mutable.update { it.copy(home = home) }
                reading = null
                go(home)
            } catch (failed: CoreException) {
                mutable.update { it.copy(listing = Listing.Failed(problemText(failed, "open your home folder"))) }
            }
        }
    }

    private fun read(folder: String, pulled: Boolean) {
        reading?.cancel()
        mutable.update {
            val filled = it.listing as? Listing.Filled
            when {
                filled != null -> it.copy(listing = filled.copy(refreshing = pulled, problem = null))
                else -> it.copy(listing = Listing.Loading("Reading ${nameOf(folder)}…"))
            }
        }
        reading = viewModelScope.launch {
            try {
                val entries = remote { listFolder(folder) }
                cache[folder] = entries
                mutable.update { now ->
                    if (now.folder != folder) return@update now
                    val paths = entries.map(FileEntry::path).toSet()
                    val kept = if (now.search == null) now.selected.intersect(paths) else now.selected
                    now.copy(listing = Listing.Filled(entries), selected = kept)
                }
            } catch (failed: CoreException) {
                val why = problemText(failed, "open this folder")
                mutable.update { now ->
                    if (now.folder != folder) return@update now
                    val filled = now.listing as? Listing.Filled
                    now.copy(listing = filled?.copy(refreshing = false, problem = why) ?: Listing.Failed(why))
                }
            }
        }
    }

    private fun open(entry: FileEntry) {
        when {
            entry.folder -> go(entry.path)
            else -> viewer.open(entry)
        }
    }

    private fun find(query: String?) {
        looking?.cancel()
        mutable.update { it.copy(search = query?.let { text -> Search(text) }, selected = emptySet()) }
    }

    private fun findInside() {
        val now = mutable.value
        val term = now.search?.query?.trim().orEmpty()
        if (term.isEmpty()) return
        looking?.cancel()
        deep(Search.Deep.Looking)
        looking = viewModelScope.launch {
            try {
                deep(Search.Deep.Found(remote { findFiles(now.folder, term) }))
            } catch (failed: CoreException) {
                deep(Search.Deep.Failed(problemText(failed, "search this folder")))
            }
        }
    }

    private fun deep(found: Search.Deep) = mutable.update { it.copy(search = it.search?.copy(deep = found)) }

    private fun pathGiven(event: FilesEvent.PathGiven) {
        val now = mutable.value
        val path = resolvePath(event.path, now.folder, now.home)
        mutable.update { it.copy(sheet = null) }
        when (event.sheet.purpose) {
            PathPurpose.GoTo -> viewer.openPath(path, onFolder = ::go, onFile = { go(parentPath(path)) })
            PathPurpose.CompareWith -> viewer.compare(event.sheet.entries.first().path, path)
            PathPurpose.MoveTo, PathPurpose.CopyTo -> changes.putAt(event.sheet, path)
        }
    }

    private fun message(title: String, text: String, download: FileEntry?) =
        mutable.update { it.copy(sheet = FileSheet.Message(title, text, download)) }
}
