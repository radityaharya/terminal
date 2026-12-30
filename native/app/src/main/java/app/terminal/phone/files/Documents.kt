package app.terminal.phone.files

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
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
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** A PDF, a page under the other. The copy on the phone is deleted when it is closed. */
@Composable
internal fun PdfScreen(name: String, bytes: ByteArray, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val cache = LocalContext.current.cacheDir
    val renderer = remember(bytes) {
        runCatching {
            val file = File.createTempFile("open", ".pdf", cache).apply { writeBytes(bytes) }
            PdfRenderer(ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)).also { file.delete() }
        }.getOrNull()
    }
    DisposableEffect(renderer) { onDispose { runCatching { renderer?.close() } } }
    // PdfRenderer draws one page at a time.
    val turn = remember(renderer) { Mutex() }
    Column(Modifier.fillMaxSize()) {
        SubBar(name, onClose)
        if (renderer == null) {
            Notice("This PDF can’t be shown. It may be damaged or protected by a password.")
            return@Column
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(renderer.pageCount) { index ->
                val page by produceState<Bitmap?>(null, renderer, index) {
                    value = withContext(Dispatchers.IO) {
                        turn.withLock {
                            runCatching {
                                renderer.openPage(index).use { page ->
                                    val width = 1600
                                    val height = (width.toLong() * page.height / page.width).toInt().coerceIn(1, 4800)
                                    Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also {
                                        it.eraseColor(android.graphics.Color.WHITE)
                                        page.render(it, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                    }
                                }
                            }.getOrNull()
                        }
                    }
                }
                page?.let {
                    Image(
                        it.asImageBitmap(),
                        "Page ${index + 1}",
                        Modifier.fillMaxWidth().background(Color.White),
                        contentScale = ContentScale.FillWidth
                    )
                }
                    ?: Loading("Page ${index + 1}")
            }
        }
    }
}

internal class Comparison(val oldPath: String, val newPath: String, val old: String, val new: String)

/** Lines only in the old file, only in the new one, and in both, in order. */
internal fun difference(old: List<String>, new: List<String>): List<Pair<Char, String>>? {
    var start = 0
    while (start < old.size && start < new.size && old[start] == new[start]) start++
    var end = 0
    while (end < old.size - start && end < new.size - start && old[old.size - 1 - end] == new[new.size - 1 - end]) end++
    val a = old.subList(start, old.size - end)
    val b = new.subList(start, new.size - end)
    // The table of the longest common lines grows with both sides.
    if (a.size.toLong() * b.size > 4_000_000) return null
    val common = Array(a.size + 1) { IntArray(b.size + 1) }
    for (i in a.indices.reversed()) {
        for (j in b.indices.reversed()) {
            common[i][j] = if (a[i] == b[j]) common[i + 1][j + 1] + 1 else maxOf(common[i + 1][j], common[i][j + 1])
        }
    }
    val out = old.take(start).map { ' ' to it }.toMutableList()
    var i = 0
    var j = 0
    while (i < a.size || j < b.size) {
        when {
            i < a.size && j < b.size && a[i] == b[j] -> {
                out.add(' ' to a[i])
                i++
                j++
            }

            j >= b.size || (i < a.size && common[i + 1][j] >= common[i][j + 1]) -> out.add('-' to a[i++])

            else -> out.add('+' to b[j++])
        }
    }
    old.takeLast(end).forEach { out.add(' ' to it) }
    return out
}

@Composable
internal fun CompareScreen(comparison: Comparison, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val lines = remember(comparison) { difference(comparison.old.lines(), comparison.new.lines()) }
    Column(Modifier.fillMaxSize()) {
        SubBar("Compare", onClose)
        Text("− ${comparison.oldPath}\n+ ${comparison.newPath}", style = Type.small, color = colors.mutedForeground)
        when {
            lines == null -> Notice("These files differ too much to line up here.")

            lines.all {
                it.first == ' '
            } -> Text("The two are the same.", Modifier.padding(vertical = 16.dp), style = Type.body, color = colors.foreground)

            else -> LazyColumn(Modifier.weight(1f).fillMaxWidth().horizontalScroll(rememberScrollState())) {
                items(lines) { (mark, text) ->
                    val fill = when (mark) {
                        '-' -> colors.destructiveSoft
                        '+' -> colors.success.copy(alpha = 0.18f)
                        else -> Color.Transparent
                    }
                    Text("$mark $text", Modifier.background(fill), style = Type.mono, color = colors.foreground, softWrap = false)
                }
            }
        }
    }
}
