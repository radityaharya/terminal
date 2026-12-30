package app.terminal.phone.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.Lucide

/** Whether the screen leaves its content to set its own margins. */
val LocalBare = compositionLocalOf { false }

/**
 * A whole page: a title, a Back arrow when `onBack` is given, buttons on the right, and the content
 * in a scrolling column with 16dp padding and 12dp gaps. Pass `scroll = false` for a LazyColumn or
 * anything that fills the page itself; the content then gets no padding.
 */
@Composable
fun Screen(
    title: String,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    scroll: Boolean = true,
    /** False while the content shows a title bar of its own. */
    header: Boolean = true,
    /** The main action, kept in reach of the thumb and above the keyboard. */
    bottom: (@Composable ColumnScope.() -> Unit)? = null,
    /** A [Fab], over the lower right corner. Leave room under a list of your own: 96dp. */
    fab: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) = Box(Modifier.fillMaxSize()) {
    Column(Modifier.fillMaxSize().background(colors.background).statusBarsPadding()) {
        if (header) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(
                    start = if (onBack ==
                        null
                    ) {
                        16.dp
                    } else {
                        4.dp
                    },
                    end = 4.dp
                ),
                verticalAlignment = Alignment.CenterVertically
            ) {
                if (onBack != null) IconAction(Lucide.ArrowLeft, "Back", onBack)
                Text(
                    title,
                    Modifier.weight(1f).padding(
                        start = if (onBack ==
                            null
                        ) {
                            0.dp
                        } else {
                            4.dp
                        }
                    ),
                    style = if (onBack ==
                        null
                    ) {
                        Type.title
                    } else {
                        Type.headline
                    },
                    color = colors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                actions()
            }
        }
        if (scroll) {
            Column(
                Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).padding(
                    start = 16.dp,
                    end = 16.dp,
                    top = 8.dp,
                    bottom = if (fab ==
                        null
                    ) {
                        24.dp
                    } else {
                        96.dp
                    }
                ),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                content = content
            )
            if (bottom != null) {
                HorizontalDivider(color = colors.border)
                Column(
                    Modifier.fillMaxWidth().background(
                        colors.panel
                    ).windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars)).padding(16.dp, 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    content = bottom
                )
            }
        } else {
            Column(Modifier.fillMaxSize()) {
                CompositionLocalProvider(LocalBare provides true) { content() }
            }
        }
    }
    if (fab != null) Box(Modifier.align(Alignment.BottomEnd).padding(16.dp)) { fab() }
}

/** A [Fab] that makes way while the person scrolls down, so that it covers no row for long. */
@Composable
fun ScrollingFab(icon: ImageVector, label: String, list: LazyListState, onClick: () -> Unit) {
    val shown by remember(list) { derivedStateOf { !list.canScrollBackward || list.lastScrolledBackward } }
    AnimatedVisibility(shown, enter = scaleIn() + fadeIn(), exit = scaleOut() + fadeOut()) { Fab(icon, label, onClick) }
}

/** The one main thing to do on a list, under the thumb. */
@Composable
fun Fab(icon: ImageVector, label: String, onClick: () -> Unit) {
    Box(
        Modifier.size(60.dp).clip(RoundedCornerShape(20.dp)).background(colors.brand).clickable(onClick = onClick),
        contentAlignment = Alignment.Center
    ) {
        Icon(icon, label, Modifier.size(26.dp), tint = colors.brandForeground)
    }
}
