package app.terminal.phone.files

import android.graphics.BitmapFactory
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.FileEntry
import uniffi.terminal_core.Opened

/** What covers the browser. */
internal sealed interface Viewer {
    data class Opening(val name: String) : Viewer

    class Text(val editor: EditorSession) : Viewer

    class Picture(val name: String, val image: ImageBitmap) : Viewer

    class Pdf(val name: String, val bytes: ByteArray) : Viewer

    class Compare(val oldPath: String, val newPath: String, val lines: List<Pair<Char, String>>?) : Viewer
}

/** Reads files and holds the one that is open. */
internal class Viewers(
    private val scope: CoroutineScope,
    private val remote: Remote,
    private val memory: FilesMemory,
    private val say: (title: String, text: String, download: FileEntry?) -> Unit
) {
    private val mutable = MutableStateFlow<Viewer?>(null)
    val open = mutable.asStateFlow()
    private var reading: Job? = null

    fun close() {
        reading?.cancel()
        mutable.value = null
    }

    fun open(entry: FileEntry) = load(entry.name, "open ${entry.name}") {
        if (entry.name.endsWith(".pdf", ignoreCase = true)) {
            if (entry.size.toLong() > TRANSFER_LIMIT) {
                refuse("${entry.name} is ${sizeText(entry.size.toLong())}. PDFs over 20 MB can’t be opened here.", null)
            } else {
                Viewer.Pdf(entry.name, remote { readDocument(entry.path) })
            }
        } else {
            view(entry.path, entry, remote { openFile(entry.path) })
        }
    }

    fun openText(path: String) = load(nameOf(path), "open ${nameOf(path)}") { view(path, null, remote { openFile(path) }) }

    /** A typed path may be a folder, which is browsed, or a file, which is opened over its folder. */
    fun openPath(path: String, onFolder: (String) -> Unit, onFile: () -> Unit) = load(nameOf(path), "open $path") {
        val opened = remote { openFile(path) }
        when (opened) {
            Opened.Folder -> {
                onFolder(path)
                null
            }

            Opened.Missing -> refuse("Nothing is at $path.", null)

            else -> {
                onFile()
                view(path, null, opened)
            }
        }
    }

    fun compare(oldPath: String, newPath: String) = load(nameOf(oldPath), "read the two files") {
        val old = remote { openFile(oldPath) }
        val new = remote { openFile(newPath) }
        if (old is Opened.Text && new is Opened.Text) {
            Viewer.Compare(oldPath, newPath, withContext(Dispatchers.Default) { difference(old.text.lines(), new.text.lines()) })
        } else {
            refuse("Only two text files can be compared.", null)
        }
    }

    private fun load(name: String, what: String, read: suspend () -> Viewer?) {
        reading?.cancel()
        mutable.value = Viewer.Opening(name)
        reading = scope.launch {
            try {
                mutable.value = read()
            } catch (failed: CoreException) {
                mutable.value = null
                say("Couldn’t open it", problemText(failed, what), null)
            }
        }
    }

    private fun refuse(why: String, download: FileEntry?): Viewer? {
        say("Can’t show this", why, download)
        return null
    }

    private suspend fun view(path: String, entry: FileEntry?, opened: Opened): Viewer? {
        val name = nameOf(path)
        return when (opened) {
            is Opened.Text -> Viewer.Text(EditorSession(scope, remote, memory, path, opened.text, opened.version))

            is Opened.Picture -> picture(name, opened.bytes) ?: refuse("$name can’t be shown. It may be damaged.", entry)

            is Opened.TooLarge ->
                refuse("$name is ${sizeText(opened.size.toLong())}. Files over 2 MB can’t be shown here.", entry)

            is Opened.Binary -> refuse("$name isn’t text or a picture, so it can’t be shown here.", entry)

            Opened.Folder -> refuse("$name is a folder.", null)

            Opened.Special -> refuse("$name is a device or a pipe, so it can’t be opened.", null)

            Opened.Missing -> refuse("$name is no longer there.", null)
        }
    }

    /** Decodes a picture no larger than a phone can show sharply when zoomed. */
    private suspend fun picture(name: String, bytes: ByteArray): Viewer? = withContext(Dispatchers.Default) {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 4096) sample *= 2
        val options = BitmapFactory.Options().apply { inSampleSize = sample }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.let { Viewer.Picture(name, it.asImageBitmap()) }
    }
}
