package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** A sheet from the bottom, for menus and for confirming what changes something. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun Sheet(
    onDismiss: () -> Unit,
    title: String? = null,
    detail: String? = null,
    /** In place of the title. */
    header: (@Composable () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = colors.card,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        // Half open, a sheet hides the button it is about.
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        dragHandle = { Handle() }
    ) {
        Column(
            Modifier.fillMaxWidth().navigationBarsPadding().verticalScroll(
                rememberScrollState()
            ).padding(start = 24.dp, end = 24.dp, top = 8.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (title != null) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(title, style = Type.headline, color = colors.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    if (detail != null) Text(detail, style = Type.small, color = colors.mutedForeground)
                }
            }
            header?.invoke()
            content()
        }
    }
}

@Composable
private fun Handle() {
    Box(Modifier.padding(top = 10.dp, bottom = 4.dp).size(36.dp, 4.dp).clip(RoundedCornerShape(50)).background(colors.input))
}

/** Asks before something is changed or ended on a server. */
@Composable
fun Confirm(
    title: String,
    detail: String,
    action: String,
    onDismiss: () -> Unit,
    destructive: Boolean = true,
    icon: ImageVector? = null,
    onConfirm: () -> Unit
) {
    Sheet(onDismiss, title, detail) {
        Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            ActionButton("Cancel", onDismiss, Modifier.weight(1f), ButtonKind.Outline)
            ActionButton(
                action,
                {
                    onDismiss()
                    onConfirm()
                },
                Modifier.weight(1f),
                if (destructive) ButtonKind.Destructive else ButtonKind.Primary,
                icon = icon
            )
        }
    }
}
