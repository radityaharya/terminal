package app.terminal.phone.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Ellipsis
import com.composables.icons.lucide.Lucide

/** The ANSI colours of a theme that its row shows: red to cyan. */
private val SHOWN = 1..6

/** The themes, under a terminal in the colours of the one in use. */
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
    val used = state.themes.find { it.inUse }
    fun look(theme: ThemeItem) = if (dark) theme.dark else theme.light
    Screen(
        "Themes",
        onBack = onBack,
        scroll = false,
        actions = { if (used != null) IconAction(Lucide.Ellipsis, "Options for ${used.name}", { onMenu(used.id) }) }
    ) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 16.dp)) {
            state.problem?.let { problem -> item(key = "problem") { Notice(problem) } }
            if (used != null) item(key = "specimen") { Specimen(look(used)) }
            items(state.themes, key = { it.id }) { theme ->
                ThemeRow(theme, look(theme), onMenu = { onMenu(theme.id) }) {
                    if (!theme.inUse) {
                        tick()
                        onUse(theme.id)
                    }
                }
            }
        }
        BottomBar {
            Row(Modifier.padding(horizontal = 12.dp, vertical = 4.dp), Arrangement.spacedBy(8.dp)) {
                ActionButton("New theme", onNew, Modifier.weight(1f))
                ActionButton("Import", onImport, Modifier.weight(1f), ButtonKind.Outline)
            }
        }
    }
}

/** A theme by its name and colours, on its own background. The one in use has a tick. */
@Composable
private fun ThemeRow(theme: ThemeItem, look: ThemeLook, onMenu: () -> Unit, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .combinedClickable(role = Role.RadioButton, onLongClickLabel = "Options", onLongClick = onMenu, onClick = onClick)
            .semantics { selected = theme.inUse }.heightIn(min = 48.dp).padding(horizontal = ROW_MARGIN, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            theme.name,
            Modifier.weight(1f),
            style = if (theme.inUse) Type.heading else Type.strong,
            color = colors.foreground,
            maxLines = 1,
            overflow = TextOverflow.MiddleEllipsis
        )
        if (theme.inUse) Icon(Lucide.Check, null, Modifier.size(20.dp), tint = colors.foreground)
        Row(
            Modifier.clip(RoundedCornerShape(8.dp)).background(look.terminal.background).padding(8.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            for (index in SHOWN) Box(Modifier.size(8.dp, 17.dp).background(Color(look.terminal.ansi[index])))
        }
    }
}

/** A tiny terminal in the colours of a theme. */
@Composable
private fun Specimen(look: ThemeLook) {
    val shape = RoundedCornerShape(16.dp)
    val palette = look.terminal
    val mono = Type.mono.copy(fontFamily = FontFamily.Monospace, fontSize = 13.sp, lineHeight = 19.sp)
    fun ansi(index: Int) = Color(palette.ansi[index])

    @Composable
    fun line(vararg parts: Pair<String, Color>) = Row {
        for ((text, color) in parts) Text(text, style = mono, color = color, maxLines = 1, softWrap = false)
    }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(
            Modifier.fillMaxWidth().padding(start = 4.dp, end = 4.dp, top = 8.dp, bottom = 12.dp).clip(shape)
                .background(palette.background).border(1.dp, colors.border, shape).padding(horizontal = 12.dp, vertical = 14.dp)
        ) {
            val text = palette.foreground
            line("web-01 " to ansi(2), "~" to ansi(4), "$ ls" to text)
            line("logs " to ansi(4), "run.sh " to ansi(2), "a.tar" to ansi(1))
            line("main " to ansi(5), "2 new " to ansi(3), "ok" to ansi(6))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("$ ", style = mono, color = text)
                Box(Modifier.size(8.dp, 17.dp).background(look.cursor))
            }
        }
    }
}

/** What can be done with a theme besides using it. */
@Composable
fun ThemeMenu(theme: ThemeItem, onDismiss: () -> Unit, onEdit: () -> Unit, onCopy: () -> Unit, onExport: () -> Unit, onDelete: () -> Unit) {
    fun word(label: String, danger: Boolean = false, action: () -> Unit) = Word(label, danger = danger) {
        onDismiss()
        action()
    }
    Sheet(onDismiss, theme.name, if (theme.builtIn) "Comes with the app. Copy it to change its colours." else null) {
        Words(
            listOfNotNull(
                word("Edit colours", action = onEdit).takeUnless { theme.builtIn },
                word("Copy and edit", action = onCopy),
                word("Export to a file", action = onExport)
            )
        )
        if (!theme.builtIn) Words(listOf(word("Delete", danger = true, action = onDelete)), quiet = true)
    }
}
