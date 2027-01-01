package app.terminal.phone.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Grey rows in the shape of what is coming, which feels shorter than a spinner. */
@Composable
fun Skeleton(rows: Int = 5, modifier: Modifier = Modifier) {
    val glow by rememberInfiniteTransition().animateFloat(0.45f, 1f, infiniteRepeatable(tween(800), RepeatMode.Reverse))
    Column(modifier.fillMaxWidth().semantics { contentDescription = "Loading" }) {
        repeat(rows) { index ->
            Row(Modifier.fillMaxWidth().height(48.dp).alpha(glow), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Box(Modifier.fillMaxWidth(if (index % 2 == 0) 0.4f else 0.3f).height(14.dp).background(colors.muted))
                Box(Modifier.size(if (index % 3 == 0) 40.dp else 56.dp, 12.dp).background(colors.muted))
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

/** Says that there is nothing, and what would be here. */
@Composable
fun Empty(title: String, detail: String? = null, action: (@Composable () -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(horizontal = ROW_MARGIN, vertical = 24.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, style = Type.headline, color = colors.foreground)
        if (detail != null) Text(detail, style = Type.body, color = colors.mutedForeground)
        if (action != null) Box(Modifier.padding(top = 16.dp)) { action() }
    }
}

/** An error, with a way to try again. */
@Composable
fun Notice(text: String, warning: Boolean = false, retry: (() -> Unit)? = null) {
    val (fill, ink) = if (warning) colors.warningSoft to colors.warning else colors.destructiveSoft to colors.destructive
    Column(
        Modifier.padding(vertical = 8.dp).fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(fill).padding(horizontal = 16.dp)
            .padding(top = 12.dp, bottom = if (retry == null) 12.dp else 0.dp)
    ) {
        Text(text, style = Type.small, color = ink)
        if (retry != null) {
            Box(Modifier.heightIn(min = 48.dp).clickable(role = Role.Button, onClick = retry), contentAlignment = Alignment.CenterStart) {
                Text("Try again", style = Type.heading, color = ink)
            }
        }
    }
}
