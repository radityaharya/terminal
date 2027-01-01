package app.terminal.phone.files

import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import java.lang.reflect.Proxy
import java.util.concurrent.CountDownLatch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import uniffi.terminal_core.ConnectionInterface
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.FileEntry
import uniffi.terminal_core.Opened
import uniffi.terminal_core.SaveOutcome

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class FilesViewModelTest {
    private var denied = false
    private val saved = mutableListOf<String>()
    private val uploaded = mutableListOf<String>()
    private val deleted = mutableListOf<String>()

    /** Holds an upload open until the test lets it through. */
    private val arriving = CountDownLatch(1)

    private val unused = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(ConnectionInterface::class.java)) { _, method, _ ->
        error("Not expected: ${method.name}")
    } as ConnectionInterface

    /** A server with a home folder that holds `docs` and `a.txt`. */
    private val server = object : ConnectionInterface by unused {
        override fun homeFolder() = "/home/u"

        override fun listFolder(folder: String): List<FileEntry> {
            if (denied) throw CoreException.Failed("find: ‘x’: Permission denied")
            if (folder != "/home/u") return emptyList()
            return listOf(FileEntry("docs", "/home/u/docs", true, 0uL, 0), FileEntry("a.txt", "/home/u/a.txt", false, 3uL, 0))
        }

        override fun uploadFile(path: String, data: ByteArray, replace: Boolean): Boolean {
            uploaded += path
            arriving.await()
            return true
        }

        override fun deleteFile(path: String) {
            deleted += path
        }

        override fun openFile(path: String) = Opened.Text("one", "v1")

        override fun saveFile(path: String, text: String, version: String): SaveOutcome {
            saved += text
            return SaveOutcome.Done("v2")
        }
    }

    private val memory = FilesMemory(
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("test", Context.MODE_PRIVATE)
    )
    private val model = FilesViewModel("web-01", { server }, memory, {})
    private val state get() = model.state.value

    private fun waitFor(done: () -> Boolean) {
        repeat(500) {
            shadowOf(Looper.getMainLooper()).idle()
            if (done()) return
            Thread.sleep(10)
        }
        error("It never happened: $state")
    }

    private fun filled() = state.listing is Listing.Filled

    @Test
    fun backGoesUpToWhatWasReadBeforeAndThenLeaves() {
        model.refresh()
        waitFor(::filled)
        assertEquals(false, state.canGoUp)
        model.on(FilesEvent.Go("/home/u/docs"))
        waitFor(::filled)
        assertEquals(true, state.canGoUp)
        denied = true
        model.on(FilesEvent.Back)
        // The folder is there at once, and stays when reading it again fails.
        assertEquals(2, state.shown.size)
        waitFor { (state.listing as Listing.Filled).problem != null }
        assertEquals(2, state.shown.size)
        assertTrue("permission" in (state.listing as Listing.Filled).problem.orEmpty())
    }

    @Test
    fun savingSendsTheTextAndMarksItSaved() {
        model.refresh()
        waitFor(::filled)
        model.on(FilesEvent.Open(state.shown.last()))
        waitFor { model.viewer.open.value is Viewer.Text }
        val editor = (model.viewer.open.value as Viewer.Text).editor
        editor.text.edit { append(" two") }
        assertTrue(editor.dirty)
        editor.save()
        waitFor { editor.state.value.save == SaveState.Saved }
        assertEquals(listOf("one two"), saved)
        assertEquals(false, editor.dirty)
    }

    @Test
    fun cancellingAnUploadTakesBackTheFileOnItsWayAndSendsNoMore() {
        model.refresh()
        waitFor(::filled)
        val file = { name: String -> LocalFile(name, 3) { "abc".byteInputStream() } }
        model.transfers.upload(listOf(file("b.txt"), file("c.txt")))
        waitFor { uploaded.isNotEmpty() }
        model.on(FilesEvent.CancelTransfer)
        assertEquals(false, state.busy?.cancellable)
        arriving.countDown()
        waitFor { state.busy == null }
        assertEquals(listOf("/home/u/b.txt"), uploaded)
        assertEquals(listOf("/home/u/b.txt"), deleted)
    }
}
