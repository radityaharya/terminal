package app.terminal.phone.ui

import androidx.compose.animation.AnimatedVisibilityScope
import androidx.compose.animation.SharedTransitionScope
import androidx.compose.animation.SharedTransitionScope.ResizeMode
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale

private class Stage(val shared: SharedTransitionScope, val screen: AnimatedVisibilityScope)

private val LocalStage = staticCompositionLocalOf<Stage?> { null }

/** Makes [morph] work in a screen that `scope` brings in and takes away. */
@Composable
fun SharedTransitionScope.Staged(scope: AnimatedVisibilityScope, content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalStage provides Stage(this, scope), content = content)

/**
 * What has the same `key` on two screens is one thing, which grows from its place on the one to its
 * place on the other. Only its picture is scaled: a terminal must not be laid out at sizes in between.
 */
@Composable
fun Modifier.morph(key: String): Modifier {
    val stage = LocalStage.current ?: return this
    return with(stage.shared) {
        this@morph.sharedBounds(
            rememberSharedContentState(key),
            stage.screen,
            resizeMode = ResizeMode.scaleToBounds(ContentScale.FillWidth, Alignment.TopStart)
        )
    }
}
