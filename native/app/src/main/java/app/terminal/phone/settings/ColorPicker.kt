package app.terminal.phone.settings

import android.graphics.Color as AndroidColor
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.fadingEdges

/** A colour as a hue of 0 to 360, and how strong and how light it is, each 0 to 1. */
data class Hsv(val hue: Float, val saturation: Float, val value: Float) {
    val color get() = Color(AndroidColor.HSVToColor(floatArrayOf(hue, saturation, value)))

    /** As a theme file writes it, keeping the alpha of the colour it replaces. */
    fun hex(alpha: Int): String {
        val argb = color.toArgb()
        return hexText(argb shr 16 and 255, argb shr 8 and 255, argb and 255, alpha)
    }
}

fun Color.toHsv(): Hsv {
    val parts = FloatArray(3)
    AndroidColor.colorToHSV(toArgb(), parts)
    return Hsv(parts[0], parts[1], parts[2])
}

/** The theme’s own colours, one press each. */
@Composable
fun Swatches(values: List<String>, chosen: String, onPick: (String) -> Unit) {
    val scroll = rememberScrollState()
    Row(Modifier.fillMaxWidth().fadingEdges(scroll).horizontalScroll(scroll)) {
        for (value in values) {
            val on = value.equals(chosen, ignoreCase = true)
            Box(
                Modifier.size(48.dp).selectable(on, role = Role.RadioButton) { onPick(value) }
                    .semantics { contentDescription = value },
                contentAlignment = Alignment.Center
            ) {
                Box(
                    Modifier.size(if (on) 44.dp else 36.dp)
                        .border(if (on) 2.dp else 1.dp, if (on) colors.foreground else colors.input, CircleShape)
                        .padding(if (on) 4.dp else 1.dp).clip(CircleShape).background(hexColor(value) ?: colors.muted)
                )
            }
        }
    }
}

/** How strong across and how light upwards, of one hue. A press or a drag picks. */
@Composable
fun ShadeField(hsv: Hsv, onPick: (Hsv) -> Unit) {
    val now by rememberUpdatedState(hsv)
    val pick by rememberUpdatedState(onPick)
    Canvas(
        Modifier.fillMaxWidth().height(160.dp).semantics { contentDescription = "Saturation and brightness" }
            .pointerInput(Unit) {
                fun report(at: Offset) = pick(
                    now.copy(
                        saturation = (at.x / size.width).coerceIn(0f, 1f),
                        value = 1f - (at.y / size.height).coerceIn(0f, 1f)
                    )
                )
                awaitEachGesture {
                    // Consumed, so that the sheet doesn’t move along with the finger.
                    val down = awaitFirstDown()
                    down.consume()
                    report(down.position)
                    drag(down.id) {
                        it.consume()
                        report(it.position)
                    }
                }
            }
    ) {
        val corner = CornerRadius(12.dp.toPx())
        drawRoundRect(Brush.horizontalGradient(listOf(Color.White, Hsv(hsv.hue, 1f, 1f).color)), cornerRadius = corner)
        drawRoundRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black)), cornerRadius = corner)
        val inset = 12.dp.toPx()
        val at = Offset(
            (hsv.saturation * size.width).coerceIn(inset, size.width - inset),
            ((1f - hsv.value) * size.height).coerceIn(inset, size.height - inset)
        )
        drawCircle(Color.Black, 11.dp.toPx(), at, style = Stroke(1.dp.toPx()))
        drawCircle(Color.White, 9.dp.toPx(), at, style = Stroke(3.dp.toPx()))
    }
}

private val HUES = (0..6).map { Hsv(it * 60f, 1f, 1f).color }

/** The rainbow with a slider over it, whose own track is left clear. */
@Composable
fun HueBar(hue: Float, onPick: (Float) -> Unit) {
    Box(Modifier.fillMaxWidth().height(48.dp), contentAlignment = Alignment.Center) {
        Box(Modifier.fillMaxWidth().height(16.dp).clip(CircleShape).background(Brush.horizontalGradient(HUES)))
        Slider(
            hue,
            onPick,
            Modifier.fillMaxWidth().semantics { contentDescription = "Hue" },
            valueRange = 0f..360f,
            colors = SliderDefaults.colors(
                thumbColor = colors.foreground,
                activeTrackColor = Color.Transparent,
                inactiveTrackColor = Color.Transparent
            )
        )
    }
}
