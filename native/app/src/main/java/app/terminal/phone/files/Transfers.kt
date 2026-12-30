package app.terminal.phone.files

import app.terminal.phone.ui.Toasts
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.FileEntry

/** A file on the phone, chosen to be uploaded. */
internal class LocalFile(val name: String, val size: Long?, val open: () -> InputStream)

/** The most one file can be to be moved to or from the phone here. */
internal const val TRANSFER_LIMIT = 20 * 1024 * 1024

/** Files between the phone and the server, one at a time, with progress in words. */
internal class Transfers(
    private val scope: CoroutineScope,
    private val remote: Remote,
    private val state: MutableStateFlow<BrowserState>,
    private val changed: () -> Unit
) {
    private var waiting: List<LocalFile> = emptyList()

    /** The transfer that Cancel stops. */
    private var running: Stop? = null

    /**
     * The core can't stop in the middle of a file, so a cancel is looked at between files and after the one
     * that is on its way, which is taken back.
     */
    fun cancel() {
        running?.asked = true
        state.update {
            it.copy(busy = it.busy?.copy(text = "Cancelling once the file on its way is through…", cancellable = false))
        }
    }

    /** `create` makes the file on the phone for a name. */
    fun download(entries: List<FileEntry>, create: (String) -> OutputStream) {
        val files = entries.filterNot { it.folder }
        val large = files.filter { it.size > TRANSFER_LIMIT.toULong() }
        val fitting = files - large.toSet()
        state.update { it.copy(selected = emptySet(), sheet = null) }
        inBackground("Download cancelled") { stop ->
            val failed = mutableListOf<String>()
            for ((index, entry) in fitting.withIndex()) {
                if (stop.asked) break
                progress("Downloading", entry.name, entry.size.toLong(), index, fitting.size)
                try {
                    val bytes = remote { readDocument(entry.path) }
                    if (!stop.asked) withContext(Dispatchers.IO) { create(entry.name).use { it.write(bytes) } }
                } catch (problem: CoreException) {
                    failed += problemText(problem, "download ${entry.name}")
                } catch (problem: IOException) {
                    failed += "Couldn’t save ${entry.name} on this phone."
                }
            }
            failed += large.map { "${it.name} is ${sizeText(it.size.toLong())}. Files over 20 MB can’t be downloaded here." }
            when {
                failed.isNotEmpty() -> say("Couldn’t download", failed.joinToString("\n"))
                !stop.asked -> Toasts.show("Saved ${fitting.singleOrNull()?.name ?: "${fitting.size} files"} to your phone")
            }
        }
    }

    /** Uploads into the folder on screen. Asks first when a name is taken. */
    fun upload(files: List<LocalFile>) {
        val there = (state.value.listing as? Listing.Filled)?.entries.orEmpty().map { it.name }.toSet()
        val taken = files.map { it.name }.filter { it in there }
        if (taken.isEmpty()) {
            send(files, replace = false)
        } else {
            waiting = files
            state.update { it.copy(sheet = FileSheet.Replace(taken)) }
        }
    }

    fun answer(replace: Boolean) {
        val files = waiting
        waiting = emptyList()
        val there = (state.value.listing as? Listing.Filled)?.entries.orEmpty().map { it.name }.toSet()
        state.update { it.copy(sheet = null) }
        send(if (replace) files else files.filterNot { it.name in there }, replace)
    }

    private fun send(files: List<LocalFile>, replace: Boolean) {
        if (files.isEmpty()) return
        val folder = state.value.folder
        val there = (state.value.listing as? Listing.Filled)?.entries.orEmpty().map { it.name }.toSet()
        inBackground("Upload cancelled") { stop ->
            val failed = mutableListOf<String>()
            for ((index, file) in files.withIndex()) {
                if (stop.asked) break
                progress("Uploading", file.name, file.size, index, files.size)
                try {
                    val bytes = withContext(Dispatchers.IO) { file.open().use { it.readUpTo(TRANSFER_LIMIT) } }
                    when {
                        bytes == null -> failed += "${file.name} is over 20 MB, which is too large to upload here."
                        !stop.asked -> send(file.name, childPath(folder, file.name), bytes, replace && file.name in there, stop, failed)
                    }
                } catch (problem: CoreException) {
                    failed += problemText(problem, "upload ${file.name}")
                } catch (problem: IOException) {
                    failed += "Couldn’t read ${file.name} from this phone."
                }
            }
            changed()
            when {
                failed.isNotEmpty() -> say("Couldn’t upload", failed.joinToString("\n"))
                !stop.asked -> Toasts.show("Uploaded ${files.singleOrNull()?.name ?: "${files.size} files"}")
            }
        }
    }

    /** One file. After a cancel, a new one is deleted again; one that replaced another can't be taken back. */
    private suspend fun send(name: String, path: String, bytes: ByteArray, over: Boolean, stop: Stop, failed: MutableList<String>) {
        when {
            !remote { uploadFile(path, bytes, over) } -> failed += "$name is already there, so it was left as it was."
            stop.asked && over -> failed += "$name had already replaced the old one before the cancel."
            stop.asked -> remote { deleteFile(path) }
        }
    }

    private fun inBackground(cancelled: String, work: suspend (Stop) -> Unit) {
        val stop = Stop()
        running = stop
        scope.launch {
            try {
                work(stop)
                if (stop.asked) Toasts.show(cancelled)
            } finally {
                state.update { it.copy(busy = null) }
            }
        }
    }

    private fun progress(doing: String, name: String, size: Long?, index: Int, of: Int) {
        val length = size?.let { ", ${sizeText(it)}" }.orEmpty()
        val count = if (of > 1) " (${index + 1} of $of)" else ""
        val done = if (of > 1) index.toFloat() / of else null
        state.update { it.copy(busy = Busy("$doing $name$length$count…", done, cancellable = true)) }
    }

    private fun say(title: String, text: String) = state.update { it.copy(sheet = FileSheet.Message(title, text)) }
}

private class Stop {
    var asked = false
}
