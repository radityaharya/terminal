package app.terminal.phone.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

/** Changes one colour: from the theme’s own, by hand on the spectrum, or by its code. */
@Composable
fun ColorSheet(label: String, value: String, swatches: List<String>, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    var text by rememberSaveable(label) { mutableStateOf(value) }
    // Kept beside the code, which forgets the hue of black and white.
    var hsv by remember(label) { mutableStateOf((hexColor(text) ?: Color.Black).toHsv()) }
    val color = hexColor(text)
    val tick = rememberTick()
    fun write(new: String) {
        text = new
        hexColor(new)?.let { hsv = it.toHsv() }
    }
    fun mix(new: Hsv) {
        hsv = new
        text = new.hex((color ?: hexColor(value))?.toArgb()?.ushr(24) ?: 255)
    }
    Sheet(onDismiss, label) {
        Swatches(swatches, text) {
            tick()
            write(it)
        }
        ShadeField(hsv, ::mix)
        HueBar(hsv.hue) { mix(hsv.copy(hue = it)) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Labelled("Before", value)
            Labelled("After", text)
            Field(
                text,
                { write(it.trim()) },
                "Colour code",
                Modifier.weight(1f),
                options = KeyboardOptions(autoCorrectEnabled = false),
                exact = true,
                problem = if (color == null) "Use # and six digits, such as #7aa2f7." else null
            )
        }
        ActionButton("Use this colour", { onPick(text.lowercase()) }, Modifier.fillMaxWidth(), enabled = color != null)
    }
}

@Composable
private fun Labelled(label: String, value: String) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = Type.label, color = colors.foreground)
        Swatch(value, Modifier.width(56.dp).height(56.dp))
    }
}
