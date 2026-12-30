package app.terminal.phone.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import kotlin.math.roundToInt

/** Changes one colour, by its code or with sliders. */
@Composable
fun ColorSheet(label: String, value: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    var text by rememberSaveable(label) { mutableStateOf(value) }
    val color = hexColor(text)
    Sheet(onDismiss, label) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Labelled("Now", value, Modifier.weight(1f))
            Labelled("New", text, Modifier.weight(1f))
        }
        Field(
            text,
            { text = it.trim() },
            "Colour code",
            options = KeyboardOptions(autoCorrectEnabled = false),
            exact = true,
            problem = if (color == null) "Use # and six digits, such as #7aa2f7." else null
        )
        Sliders(color ?: hexColor(value) ?: Color.Black) { text = it }
        ActionButton("Use this colour", { onPick(text.lowercase()) }, Modifier.fillMaxWidth(), enabled = color != null)
    }
}

@Composable
private fun Labelled(label: String, value: String, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = Type.small, color = colors.mutedForeground)
        Swatch(value, Modifier.fillMaxWidth().height(56.dp))
    }
}

/** Red, green and blue. Alpha is kept as it was. */
@Composable
private fun Sliders(color: Color, onChange: (String) -> Unit) {
    val argb = color.toArgb()
    val alpha = argb ushr 24
    val parts = listOf(argb shr 16 and 255, argb shr 8 and 255, argb and 255)
    listOf("Red", "Green", "Blue").forEachIndexed { index, name ->
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(name, Modifier.width(48.dp), style = Type.small, color = colors.foreground)
            Slider(
                parts[index].toFloat(),
                { moved ->
                    val next = parts.toMutableList().also { it[index] = moved.roundToInt() }
                    onChange(hexText(next[0], next[1], next[2], alpha))
                },
                Modifier.weight(1f).semantics { contentDescription = name },
                valueRange = 0f..255f,
                colors = SliderDefaults.colors(
                    thumbColor = colors.foreground,
                    activeTrackColor = colors.foreground,
                    inactiveTrackColor = colors.muted
                )
            )
            Text("${parts[index]}", Modifier.width(32.dp), style = Type.mono, color = colors.mutedForeground)
        }
    }
}
