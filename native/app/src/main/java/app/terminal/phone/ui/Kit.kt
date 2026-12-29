package app.terminal.phone.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide

/**
 * A whole page: a title, a Back arrow when `onBack` is given, buttons on the right, and the content
 * in a scrolling column with 16dp padding and 12dp gaps. Pass `scroll = false` for a LazyColumn or
 * anything that fills the page itself; the content then gets no padding.
 */
/** Whether the screen leaves its content to set its own margins. */
val LocalBare = compositionLocalOf { false }

@Composable
fun Screen(
    title: String,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    scroll: Boolean = true,
    /** False while the content shows a title bar of its own. */
    header: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(Modifier.fillMaxSize().background(colors.background).statusBarsPadding()) {
        if (header) Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = if (onBack == null) 16.dp else 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) IconAction(Lucide.ArrowLeft, "Back", onBack)
            Text(title, Modifier.weight(1f).padding(start = if (onBack == null) 0.dp else 4.dp), style = if (onBack == null) Type.title else Type.headline, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            actions()
        }
        if (scroll) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        } else {
            Column(Modifier.fillMaxSize()) {
                CompositionLocalProvider(LocalBare provides true) { content() }
            }
        }
    }
}

/** A 48dp icon button. */
@Composable
fun IconAction(icon: ImageVector, label: String, onClick: () -> Unit, tint: Color = colors.foreground) {
    IconButton(onClick = onClick) { Icon(icon, label, Modifier.size(20.dp), tint = tint) }
}

/** A flat bordered card. */
@Composable
fun Card(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.card).border(1.dp, colors.border, RoundedCornerShape(16.dp)).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (title != null) Text(title, style = Type.heading, color = colors.foreground)
        content()
    }
}

/** A titled card that holds [ListRow]s. */
@Composable
fun Group(title: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (title != null) Text(title, Modifier.padding(start = 4.dp, top = 8.dp), style = Type.label, color = colors.mutedForeground)
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(colors.card).border(1.dp, colors.border, RoundedCornerShape(16.dp)), content = content)
    }
}

/** One row of a [Group]. `divider` draws the line above it: pass `false` for the first. */
@Composable
fun ListRow(
    title: String,
    subtitle: String? = null,
    icon: ImageVector? = null,
    divider: Boolean = true,
    subtitleColor: Color = colors.mutedForeground,
    onLongClick: (() -> Unit)? = null,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    if (divider) HorizontalDivider(color = colors.border)
    val press = if (onClick != null) Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick) else Modifier
    Row(Modifier.fillMaxWidth().then(press).heightIn(min = 56.dp).padding(16.dp, 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint = colors.foreground)
        Column(Modifier.weight(1f)) {
            Text(title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrEmpty()) Text(subtitle, style = Type.small, color = subtitleColor, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        if (trailing != null) trailing() else if (onClick != null) Icon(Lucide.ChevronRight, null, Modifier.size(18.dp), tint = colors.mutedForeground)
    }
}

enum class ButtonKind { Primary, Secondary, Outline, Destructive }

@Composable
fun ActionButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, kind: ButtonKind = ButtonKind.Primary, enabled: Boolean = true) {
    val (fill, text) = when (kind) {
        ButtonKind.Primary -> colors.primary to colors.primaryForeground
        ButtonKind.Secondary -> colors.muted to colors.foreground
        ButtonKind.Outline -> Color.Transparent to colors.foreground
        ButtonKind.Destructive -> colors.destructiveSoft to colors.destructive
    }
    Button(
        onClick, modifier.heightIn(min = 48.dp), enabled = enabled, shape = RoundedCornerShape(12.dp),
        colors = ButtonDefaults.buttonColors(containerColor = fill, contentColor = text),
        border = if (kind == ButtonKind.Outline) BorderStroke(1.dp, colors.input) else null,
    ) { Text(label, style = Type.label) }
}

/** A row of choices, one of them taken. */
@Composable
fun Segmented(options: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(colors.muted).padding(3.dp)) {
        for ((key, label) in options) {
            Box(
                Modifier.weight(1f).heightIn(min = 42.dp).clip(RoundedCornerShape(9.dp)).background(if (key == value) colors.card else Color.Transparent).clickable { onChange(key) },
                contentAlignment = Alignment.Center,
            ) { Text(label, style = Type.label, color = if (key == value) colors.foreground else colors.mutedForeground, maxLines = 1) }
        }
    }
}

@Composable
fun Field(value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, lines: Int = 1, options: KeyboardOptions = KeyboardOptions.Default, secret: Boolean = false) {
    OutlinedTextField(value, onChange, modifier.fillMaxWidth(), label = { Text(label) }, singleLine = lines == 1, minLines = lines, shape = RoundedCornerShape(12.dp), keyboardOptions = options, visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None)
}

@Composable
fun Loading(text: String = "Loading…") {
    Column(Modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        CircularProgressIndicator(color = colors.foreground)
        Text(text, style = Type.small, color = colors.mutedForeground)
    }
}

@Composable
fun Empty(title: String, detail: String? = null, action: (@Composable () -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = Type.heading, color = colors.foreground)
        if (detail != null) Text(detail, style = Type.small, color = colors.mutedForeground)
        action?.invoke()
    }
}

/** An error, with a way to try again. */
@Composable
fun Notice(text: String, warning: Boolean = false, retry: (() -> Unit)? = null) {
    val (fill, ink) = if (warning) colors.warningSoft to colors.warning else colors.destructiveSoft to colors.destructive
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(fill).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(text, style = Type.small, color = ink)
        if (retry != null) ActionButton("Try again", retry, kind = ButtonKind.Outline)
    }
}

/** A sheet from the bottom, for menus and for confirming what changes something. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = colors.card) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
    }
}

/** Asks before something is changed or ended on a server. */
@Composable
fun Confirm(title: String, detail: String, action: String, onDismiss: () -> Unit, destructive: Boolean = true, onConfirm: () -> Unit) {
    Sheet(onDismiss) {
        Text(title, style = Type.headline, color = colors.foreground)
        Text(detail, style = Type.body, color = colors.mutedForeground)
        ActionButton(action, {
            onDismiss()
            onConfirm()
        }, Modifier.fillMaxWidth(), if (destructive) ButtonKind.Destructive else ButtonKind.Primary)
        ActionButton("Cancel", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
