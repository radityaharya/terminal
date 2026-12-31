package app.terminal.phone.files

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.TitleBar
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

private sealed interface Pdf {
    data object Opening : Pdf

    data object Broken : Pdf

    class Open(val renderer: PdfRenderer) : Pdf
}

private const val WIDTH = 1600

/** A PDF, a page under the other. The copy on the phone is deleted as soon as it is open. */
@Composable
internal fun PdfContent(name: String, bytes: ByteArray, onBack: () -> Unit) {
    val cache = LocalContext.current.cacheDir
    val pdf by produceState<Pdf>(Pdf.Opening, bytes) { value = withContext(Dispatchers.IO) { open(bytes, cache) } }
    val shown = pdf
    DisposableEffect(shown) { onDispose { (shown as? Pdf.Open)?.renderer?.close() } }
    val list = rememberLazyListState()
    Column(Modifier.fillMaxSize().navigationBarsPadding()) {
        val pages = (shown as? Pdf.Open)?.renderer?.pageCount
        TitleBar(shownName(name), onBack, note = pages?.let { "Page ${list.firstVisibleItemIndex + 1} of $it" })
        when (shown) {
            Pdf.Opening -> Loading("Opening…")

            Pdf.Broken -> Column(Modifier.padding(16.dp)) {
                Notice("This PDF can’t be shown. It may be damaged or protected by a password.")
            }

            is Pdf.Open -> {
                // PdfRenderer draws one page at a time.
                val turn = remember(shown) { Mutex() }
                LazyColumn(Modifier.fillMaxSize(), list, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(shown.renderer.pageCount) { index -> Page(shown.renderer, turn, index) }
                }
            }
        }
    }
}

@Composable
private fun Page(renderer: PdfRenderer, turn: Mutex, index: Int) {
    val page by produceState<Bitmap?>(null, renderer, index) {
        value = withContext(Dispatchers.IO) { turn.withLock { draw(renderer, index) } }
    }
    val drawn = page
    if (drawn == null) {
        // The shape of a sheet of paper, so that the pages below don’t jump.
        Column(Modifier.fillMaxWidth().aspectRatio(0.71f)) { Loading("Page ${index + 1}") }
    } else {
        Image(
            drawn.asImageBitmap(),
            "Page ${index + 1}",
            Modifier.fillMaxWidth().background(Color.White),
            contentScale = ContentScale.FillWidth
        )
    }
}

private fun open(bytes: ByteArray, cache: File): Pdf = try {
    val file = File.createTempFile("open", ".pdf", cache)
    try {
        file.writeBytes(bytes)
        Pdf.Open(PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)))
    } finally {
        file.delete()
    }
} catch (broken: IOException) {
    Pdf.Broken
} catch (locked: SecurityException) {
    Pdf.Broken
}

private fun draw(renderer: PdfRenderer, index: Int): Bitmap = renderer.openPage(index).use { page ->
    val height = (WIDTH.toLong() * page.height / page.width).toInt().coerceIn(1, WIDTH * 3)
    Bitmap.createBitmap(WIDTH, height, Bitmap.Config.ARGB_8888).also {
        it.eraseColor(android.graphics.Color.WHITE)
        page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
    }
}
