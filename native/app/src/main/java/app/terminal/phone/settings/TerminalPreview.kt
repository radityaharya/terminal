package app.terminal.phone.settings

import android.graphics.Typeface
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.Typeface as FontTypeface
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.TerminalColors
import app.terminal.phone.ui.colors

/** How the terminal will look, apart from its colours. */
data class TerminalStyle(
    val typeface: Typeface,
    val size: Int = 13,
    /** `bar`, `block` or `underline`. */
    val cursor: String = "bar",
    val blink: Boolean = true
)

// Larger text than this would push the choices off the screen.
private const val LARGEST_SHOWN = 22

/** Indexes into the sixteen ANSI colours. */
private const val RED = 1
private const val GREEN = 2
private const val YELLOW = 3
private const val BLUE = 4
private const val MAGENTA = 5
private const val CYAN = 6

private fun sample(palette: TerminalColors, selection: Color?): List<AnnotatedString> {
    fun ansi(index: Int) = SpanStyle(color = Color(palette.ansi[index]))
    fun line(build: AnnotatedString.Builder.() -> Unit) = buildAnnotatedString(build)
    fun AnnotatedString.Builder.part(index: Int, text: String) = withStyle(ansi(index)) { append(text) }
    return listOf(
        line {
            part(GREEN, "deploy@web-01")
            append(":")
            part(BLUE, "~/app")
            append("$ ls")
        },
        line {
            part(BLUE, "logs  ")
            part(GREEN, "deploy.sh  ")
            part(RED, "backup.tar  ")
            part(CYAN, "current")
        },
        line {
            part(GREEN, "✔ 12 passed  ")
            part(RED, "✘ 1 failed  ")
            part(YELLOW, "2 skipped")
        },
        line {
            part(MAGENTA, "main ")
            if (selection != null) withStyle(SpanStyle(background = selection)) { append("selected text") } else part(8, "selected text")
        }
    )
}

/** A few lines of a made-up shell, in the given colours, font and cursor. */
@Composable
fun TerminalPreview(
    palette: TerminalColors,
    style: TerminalStyle,
    modifier: Modifier = Modifier,
    cursorColor: Color = palette.foreground,
    selection: Color? = null
) {
    val family = remember(style.typeface) { FontFamily(FontTypeface(style.typeface)) }
    val size = style.size.coerceAtMost(LARGEST_SHOWN)
    val text = TextStyle(fontFamily = family, fontSize = size.sp, lineHeight = (size * 1.4f).sp, color = palette.foreground)
    val lines = remember(palette, selection) { sample(palette, selection) }
    val description = "Preview of the terminal"
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(
            modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(palette.background)
                .border(1.dp, colors.border, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 12.dp)
                .clearAndSetSemantics { contentDescription = description }
        ) {
            for (line in lines) Text(line, style = text, maxLines = 1, softWrap = false, overflow = TextOverflow.Clip)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("$ ", style = text)
                Cursor(style, text, cursorColor)
            }
        }
    }
}

@Composable
private fun Cursor(style: TerminalStyle, text: TextStyle, color: Color) {
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val cell = remember(text, density) { measurer.measure("M", text).size }
    val width = with(density) { cell.width.toDp() }
    val height = with(density) { cell.height.toDp() }
    val shown = if (style.blink) blinking() else 1f
    Box(Modifier.width(width).height(height).alpha(shown)) {
        val shape = when (style.cursor) {
            "block" -> Modifier.width(width).height(height)
            "underline" -> Modifier.width(width).height(2.dp).align(Alignment.BottomStart)
            else -> Modifier.width(2.dp).height(height)
        }
        Box(shape.background(color))
    }
}

@Composable
private fun blinking(): Float {
    val alpha by rememberInfiniteTransition(label = "cursor").animateFloat(
        1f,
        0f,
        infiniteRepeatable(
            keyframes {
                durationMillis = 1_200
                1f at 0
                1f at 599
                0f at 600
            },
            RepeatMode.Restart
        ),
        label = "cursor"
    )
    return alpha
}
