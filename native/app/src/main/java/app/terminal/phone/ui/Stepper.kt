package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.terminal.phone.settings.rememberTick
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Minus
import com.composables.icons.lucide.Plus

/** A number that is stepped down and up. `less` and `more` say what the two buttons do. */
@Composable
fun Stepper(value: Int, range: IntRange, less: String, more: String, onChange: (Int) -> Unit) {
    val tick = rememberTick()
    fun step(by: Int) {
        val next = (value + by).coerceIn(range)
        if (next != value) {
            tick()
            onChange(next)
        }
    }
    Row(Modifier.clip(CircleShape).background(colors.muted), verticalAlignment = Alignment.CenterVertically) {
        IconAction(Lucide.Minus, less, { step(-1) }, if (value > range.first) colors.foreground else colors.mutedForeground)
        Text("$value", Modifier.widthIn(min = 32.dp), style = Type.mono, color = colors.foreground, textAlign = TextAlign.Center)
        IconAction(Lucide.Plus, more, { step(1) }, if (value < range.last) colors.foreground else colors.mutedForeground)
    }
}
