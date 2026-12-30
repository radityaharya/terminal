package app.terminal.phone.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.FileDown
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Trash2

private val CARD_HEIGHT = 168.dp

@Composable
fun ThemesContent(
    state: ThemesState,
    dark: Boolean,
    onBack: () -> Unit,
    onUse: (String) -> Unit,
    onMenu: (String) -> Unit,
    onNew: () -> Unit,
    onImport: () -> Unit
) {
    val tick = rememberTick()
    Screen("Themes", onBack = onBack, scroll = false) {
        LazyVerticalGrid(
            GridCells.Fixed(2),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            state.problem?.let { problem -> item(span = { GridItemSpan(maxLineSpan) }) { Notice(problem) } }
            items(state.themes, key = { it.id }) { theme ->
                ThemeCard(
                    theme,
                    if (dark) theme.dark else theme.light,
                    onClick = {
                        if (!theme.inUse) {
                            tick()
                            onUse(theme.id)
                        }
                    },
                    onMenu = { onMenu(theme.id) }
                )
            }
            item(span = { GridItemSpan(maxLineSpan) }) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    AddCard(Lucide.Plus, "New theme", "A copy of the one in use", Modifier.weight(1f), onNew)
                    AddCard(Lucide.FileDown, "Import", "From a theme file", Modifier.weight(1f), onImport)
                }
            }
        }
    }
}

/** A tiny terminal in the theme's own colours, its name, and whether it is in use. */
@Composable
private fun ThemeCard(theme: ThemeItem, look: ThemeLook, onClick: () -> Unit, onMenu: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(
        Modifier.fillMaxWidth().height(CARD_HEIGHT).clip(shape).background(colors.card)
            .border(if (theme.inUse) 2.dp else 1.dp, if (theme.inUse) colors.foreground else colors.border, shape)
            .combinedClickable(role = Role.RadioButton, onLongClick = onMenu, onClick = onClick)
            .semantics { selected = theme.inUse }
    ) {
        Box(Modifier.fillMaxWidth().weight(1f)) {
            Specimen(look)
            if (theme.inUse) {
                Row(
                    Modifier.align(Alignment.BottomEnd).padding(8.dp).clip(CircleShape).background(colors.brand)
                        .padding(start = 6.dp, end = 10.dp, top = 3.dp, bottom = 3.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(Lucide.Check, null, Modifier.size(14.dp), tint = colors.brandForeground)
                    Text("In use", style = Type.tiny, color = colors.brandForeground)
                }
            }
        }
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                theme.name,
                Modifier.weight(1f),
                style = Type.label,
                color = colors.foreground,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )
            IconAction(Lucide.Ellipsis, "Options for ${theme.name}", onMenu)
        }
    }
}

@Composable
private fun Specimen(look: ThemeLook) {
    val palette = look.terminal
    val mono = Type.mono.copy(fontFamily = FontFamily.Monospace, fontSize = 11.sp, lineHeight = 16.sp)
    fun ansi(index: Int) = Color(palette.ansi[index])

    @Composable
    fun line(vararg parts: Pair<String, Color>) = Row {
        for ((text, color) in parts) Text(text, style = mono, color = color, maxLines = 1, softWrap = false)
    }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(Modifier.fillMaxSize().background(palette.background).padding(12.dp)) {
            val text = palette.foreground
            line("web-01 " to ansi(2), "~" to ansi(4), "$ ls" to text)
            line("logs " to ansi(4), "run.sh " to ansi(2), "a.tar" to ansi(1))
            line("main " to ansi(5), "2 new " to ansi(3), "ok" to ansi(6))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("$ ", style = mono, color = text)
                Box(Modifier.size(7.dp, 13.dp).background(look.cursor))
            }
            Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                for (index in 1..6) Box(Modifier.size(10.dp).clip(CircleShape).background(ansi(index)))
            }
        }
    }
}

/** A way to a theme that isn’t here yet. */
@Composable
private fun AddCard(icon: ImageVector, title: String, detail: String, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(16.dp)
    Column(
        modifier.heightIn(min = 112.dp).clip(shape).border(1.dp, colors.input, shape)
            .combinedClickable(role = Role.Button, onClick = onClick).padding(12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)
    ) {
        Icon(icon, null, Modifier.size(24.dp), tint = colors.foreground)
        Text(title, style = Type.strong, color = colors.foreground)
        Text(detail, style = Type.tiny, color = colors.mutedForeground, textAlign = TextAlign.Center)
    }
}

/** What can be done with a theme besides using it. */
@Composable
fun ThemeMenu(theme: ThemeItem, onDismiss: () -> Unit, onEdit: () -> Unit, onCopy: () -> Unit, onExport: () -> Unit, onDelete: () -> Unit) {
    fun then(action: () -> Unit) = {
        onDismiss()
        action()
    }
    Sheet(onDismiss, theme.name, if (theme.builtIn) "Comes with the app. Make a copy to change its colours." else null) {
        Group {
            if (!theme.builtIn) ListRow("Edit colours", icon = Lucide.Pencil, divider = false, onClick = then(onEdit))
            ListRow("Make a copy to edit", icon = Lucide.Copy, divider = !theme.builtIn, onClick = then(onCopy))
            ListRow("Export to a file", icon = Lucide.Download, onClick = then(onExport))
        }
        if (!theme.builtIn) {
            Group {
                ListRow(
                    "Delete",
                    "You can undo this.",
                    Lucide.Trash2,
                    divider = false,
                    iconTint = colors.destructive,
                    onClick = then(onDelete)
                )
            }
        }
    }
}
