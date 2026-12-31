package app.terminal.phone.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

/** Grey rows in the shape of what is coming, which feels shorter than a spinner. */
@Composable
fun Skeleton(rows: Int = 5) {
    val glow by rememberInfiniteTransition().animateFloat(0.45f, 1f, infiniteRepeatable(tween(800), RepeatMode.Reverse))
    Column(
        Modifier.fillMaxWidth().clip(
            RoundedCornerShape(16.dp)
        ).background(colors.card).border(1.dp, colors.border, RoundedCornerShape(16.dp)).semantics {
            contentDescription =
                "Loading"
        }
    ) {
        repeat(rows) { index ->
            if (index > 0) HorizontalDivider(color = colors.border)
            Row(
                Modifier.padding(16.dp, 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Box(Modifier.size(40.dp).alpha(glow).clip(RoundedCornerShape(12.dp)).background(colors.muted))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(
                        Modifier.fillMaxWidth(
                            if (index % 2 ==
                                0
                            ) {
                                0.55f
                            } else {
                                0.4f
                            }
                        ).height(14.dp).alpha(glow).clip(RoundedCornerShape(4.dp)).background(colors.muted)
                    )
                    Box(
                        Modifier.fillMaxWidth(
                            if (index % 2 ==
                                0
                            ) {
                                0.35f
                            } else {
                                0.6f
                            }
                        ).height(11.dp).alpha(glow).clip(RoundedCornerShape(4.dp)).background(colors.muted)
                    )
                }
            }
        }
    }
}

@Composable
fun Loading(text: String = "Loading…") {
    Column(
        Modifier.fillMaxWidth().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        CircularProgressIndicator(color = colors.foreground)
        Text(text, style = Type.small, color = colors.mutedForeground)
    }
}

@Composable
fun Empty(title: String, detail: String? = null, action: (@Composable () -> Unit)? = null) {
    Column(
        Modifier.fillMaxWidth().padding(32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(title, style = Type.heading, color = colors.foreground)
        if (detail != null) Text(detail, style = Type.small, color = colors.mutedForeground, textAlign = TextAlign.Center)
        action?.invoke()
    }
}

/** An error, with a way to try again. */
@Composable
fun Notice(text: String, warning: Boolean = false, retry: (() -> Unit)? = null) {
    val (fill, ink) = if (warning) colors.warningSoft to colors.warning else colors.destructiveSoft to colors.destructive
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(fill).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Text(text, style = Type.small, color = ink)
        if (retry != null) ActionButton("Try again", retry, kind = ButtonKind.Outline)
    }
}
