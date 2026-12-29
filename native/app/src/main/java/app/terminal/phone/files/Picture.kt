package app.terminal.phone.files

import android.graphics.BitmapFactory
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.Notice

/** A picture as it is on the server, in the bytes the server sent. */
internal class PictureView(val name: String, val bytes: ByteArray)

/** A picture, fitted to the page. */
@Composable
internal fun PictureScreen(view: PictureView, onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    val bitmap = remember(view) { BitmapFactory.decodeByteArray(view.bytes, 0, view.bytes.size)?.asImageBitmap() }
    Column(Modifier.fillMaxSize()) {
        SubBar(title = view.name, onBack = onClose)
        if (bitmap == null) {
            Notice("This picture can’t be shown.")
        } else {
            Image(
                bitmap = bitmap,
                contentDescription = view.name,
                modifier = Modifier.weight(1f).fillMaxWidth().padding(8.dp),
                contentScale = ContentScale.Fit,
            )
        }
    }
}
