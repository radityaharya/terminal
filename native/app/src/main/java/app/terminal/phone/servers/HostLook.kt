package app.terminal.phone.servers

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Monitor
import com.composables.icons.lucide.Server
import com.composables.icons.lucide.SquareTerminal

/** The look a profile has on the computer. */
fun signOf(icon: String): ImageVector = when (icon) {
    "terminal" -> Lucide.SquareTerminal
    "key" -> Lucide.KeyRound
    "monitor" -> Lucide.Monitor
    else -> Lucide.Server
}

/** The colour a profile has on the computer, as `#rrggbb`. */
fun tintOf(color: String): Color? = try {
    color.ifEmpty { null }?.let { Color(android.graphics.Color.parseColor(it)) }
} catch (unknown: IllegalArgumentException) {
    null
}
