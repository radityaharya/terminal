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
internal const val TRANSFER_LIMIT = 20L * 1024 * 1024

private const val EXISTS = 5

/** Files between the phone and the server, one at a time, with progress in words. */
internal class Transfers(
    private val scope: CoroutineScope,
    private val remote: Remote,
    private val state: MutableStateFlow<BrowserState>,
    private val changed: () -> Unit
) {
    private var waiting: List<LocalFile> = emptyList()

    /** `create` makes the file on the phone for a name. */
    fun download(entries: List<FileEntry>, create: (String) -> OutputStream) {
        val files = entries.filterNot { it.folder }
        val large = files.filter { it.size.toLong() > TRANSFER_LIMIT }
        val fitting = files - large.toSet()
        state.update { it.copy(selected = emptySet(), sheet = null) }
        inBackground {
            val failed = mutableListOf<String>()
            fitting.forEachIndexed { index, entry ->
                progress("Downloading", entry.name, entry.size.toLong(), index, fitting.size)
                try {
                    val bytes = remote { readDocument(entry.path) }
                    withContext(Dispatchers.IO) { create(entry.name).use { it.write(bytes) } }
                } catch (problem: CoreException) {
                    failed += problemText(problem, "download ${entry.name}")
                } catch (problem: IOException) {
                    failed += "Couldn’t save ${entry.name} on this phone."
                }
            }
            failed += large.map { "${it.name} is ${sizeText(it.size.toLong())}. Files over 20 MB can’t be downloaded here." }
            if (failed.isEmpty()) {
                val what = fitting.singleOrNull()?.name ?: "${fitting.size} files"
                Toasts.show("Saved $what to your phone")
            } else {
                say(failed.joinToString("\n"))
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
        inBackground {
            val failed = mutableListOf<String>()
            files.forEachIndexed { index, file ->
                progress("Uploading", file.name, file.size, index, files.size)
                try {
                    val bytes = withContext(Dispatchers.IO) { file.open().use { it.readNBytesUpTo(TRANSFER_LIMIT) } }
                    if (bytes == null) {
                        failed += "${file.name} is over 20 MB, which is too large to upload here."
                    } else {
                        val code = remote { run(uploadCommand(childPath(folder, file.name), replace), bytes) }
                        when (code.code) {
                            0 -> Unit
                            EXISTS -> failed += "${file.name} is already there, so it was left as it was."
                            else -> failed += problemText(CoreException.Failed(code.stderr.trim()), "upload ${file.name}")
                        }
                    }
                } catch (problem: CoreException) {
                    failed += problemText(problem, "upload ${file.name}")
                } catch (problem: IOException) {
                    failed += "Couldn’t read ${file.name} from this phone."
                }
            }
            changed()
            if (failed.isEmpty()) {
                Toasts.show("Uploaded ${files.singleOrNull()?.name ?: "${files.size} files"}")
            } else {
                say(failed.joinToString("\n"))
            }
        }
    }

    private fun inBackground(work: suspend () -> Unit) {
        scope.launch {
            try {
                work()
            } finally {
                state.update { it.copy(busy = null) }
            }
        }
    }

    private fun progress(doing: String, name: String, size: Long?, index: Int, of: Int) {
        val length = size?.let { ", ${sizeText(it)}" }.orEmpty()
        val count = if (of > 1) " (${index + 1} of $of)" else ""
        state.update { it.copy(busy = "$doing $name$length$count…") }
    }

    private fun say(text: String) = state.update { it.copy(sheet = FileSheet.Message(text)) }
}

/** Writes what comes on standard input to `path`, and leaves an existing file alone unless `replace`. */
internal fun uploadCommand(path: String, replace: Boolean): String {
    val check = if (replace) "" else "if [ -e \"\$f\" ] || [ -L \"\$f\" ]; then exit $EXISTS; fi; "
    return "f=${shellQuote(path)}; ${check}cat > \"\$f\""
}

/** All of the stream, or null when it is longer than `limit`. */
private fun InputStream.readNBytesUpTo(limit: Long): ByteArray? {
    val out = java.io.ByteArrayOutputStream()
    val chunk = ByteArray(64 * 1024)
    while (true) {
        val read = read(chunk)
        if (read < 0) return out.toByteArray()
        out.write(chunk, 0, read)
        if (out.size() > limit) return null
    }
}
