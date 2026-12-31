package app.terminal.phone.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** A short word at the bottom of the screen, with one thing to do about it, such as Undo. */
object Toasts {
    class Toast(val text: String, val action: String?, val run: () -> Unit)

    var shown by mutableStateOf<Toast?>(null)

    fun show(text: String, action: String? = null, run: () -> Unit = {}) {
        shown = Toast(text, action, run)
    }
}

/** Where [Toasts] appear. The app has one. */
@Composable
fun BoxScope.ToastHost(modifier: Modifier = Modifier) {
    val toast = Toasts.shown
    var last by remember { mutableStateOf<Toasts.Toast?>(null) }
    if (toast != null) last = toast
    LaunchedEffect(toast) {
        if (toast != null) {
            delay(if (toast.action == null) 2_500 else 5_000)
            if (Toasts.shown === toast) Toasts.shown = null
        }
    }
    AnimatedVisibility(
        toast != null,
        modifier.align(Alignment.BottomCenter).padding(horizontal = 12.dp, vertical = 8.dp),
        slideInVertically { it } + fadeIn(),
        slideOutVertically { it } + fadeOut()
    ) {
        last?.let {
            Row(
                Modifier.fillMaxWidth().clip(
                    RoundedCornerShape(14.dp)
                ).background(colors.primary).heightIn(min = 48.dp).padding(start = 12.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(it.text, Modifier.weight(1f).padding(vertical = 12.dp), style = Type.label, color = colors.primaryForeground)
                if (it.action != null) {
                    TextButton({
                        it.run()
                        Toasts.shown = null
                    }) { Text(it.action, style = Type.strong, color = colors.primaryForeground) }
                }
            }
        }
    }
}
