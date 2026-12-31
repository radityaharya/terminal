package app.terminal.phone.files

import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import app.terminal.phone.ui.TitleBar

private const val CLOSEST = 8f

/** A picture: pinch to zoom, drag to move, double tap to zoom in and out again. */
@Composable
internal fun PictureContent(name: String, image: ImageBitmap, onBack: () -> Unit) {
    var scale by remember(image) { mutableFloatStateOf(1f) }
    var offset by remember(image) { mutableStateOf(Offset.Zero) }
    Column(Modifier.fillMaxSize().navigationBarsPadding()) {
        TitleBar(shownName(name), onBack, note = "${image.width} × ${image.height}")
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().clipToBounds()) {
            val width = constraints.maxWidth
            val height = constraints.maxHeight
            fun move(zoom: Float, pan: Offset) {
                scale = (scale * zoom).coerceIn(1f, CLOSEST)
                val x = width * (scale - 1) / 2
                val y = height * (scale - 1) / 2
                val next = offset + pan
                offset = Offset(next.x.coerceIn(-x, x), next.y.coerceIn(-y, y))
            }
            val gestures = rememberTransformableState { _, zoom, pan, _ -> move(zoom, pan) }
            Image(
                image,
                name,
                Modifier.fillMaxSize()
                    .pointerInput(image) {
                        detectTapGestures(onDoubleTap = { move(if (scale > 1f) 1f / scale else 3f, Offset.Zero) })
                    }
                    .transformable(gestures)
                    .graphicsLayer(scaleX = scale, scaleY = scale, translationX = offset.x, translationY = offset.y),
                contentScale = ContentScale.Fit
            )
        }
    }
}
