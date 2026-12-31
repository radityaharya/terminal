package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** Whether the screen leaves its content to set its own margins. */
val LocalBare = compositionLocalOf { false }

/**
 * A whole page: a title, a Back arrow when `onBack` is given, buttons on the right, and the content
 * in a scrolling column with 24dp padding and 12dp gaps. Pass `scroll = false` for a LazyColumn or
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
    /** A line under the title, such as which server this is. */
    subtitle: String? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    Column(Modifier.fillMaxSize().background(colors.background).statusBarsPadding()) {
        if (header) TitleBar(title, onBack, subtitle, actions = actions)
        if (scroll) {
            Column(
                Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).padding(
                    start = 24.dp,
                    end = 24.dp,
                    top = 8.dp,
                    bottom = 24.dp
                ),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                content = content
            )
            if (bottom != null) {
                Column(
                    Modifier.fillMaxWidth().background(
                        colors.background
                    ).windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars)).padding(24.dp, 12.dp),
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
}
