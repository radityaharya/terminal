package app.terminal.phone.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.LineField
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Tabs
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

private const val ACROSS = 4

@Composable
fun ThemeEditorContent(
    state: EditorState.Editing,
    onBack: () -> Unit,
    onSide: (String) -> Unit,
    onName: (String) -> Unit,
    onSpot: (Spot) -> Unit,
    onSave: () -> Unit
) {
    Screen("Edit theme", onBack = onBack, scroll = false) {
        TerminalPreview(
            state.look.terminal,
            state.style.copy(size = state.style.size.coerceAtMost(14)),
            Modifier.padding(horizontal = 12.dp),
            cursorColor = state.look.cursor,
            selection = state.look.selection
        )
        Tabs(listOf("dark" to "Dark side", "light" to "Light side"), state.side, onSide)
        LazyColumn(
            Modifier.weight(1f),
            contentPadding = PaddingValues(horizontal = 24.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            item(key = "name") { LineField(state.name, onName, "Name", problem = state.nameProblem) }
            for ((title, spots) in state.groups) {
                item(key = title) {
                    Text(title, Modifier.padding(top = 12.dp), style = Type.label, color = colors.mutedForeground)
                }
                items(spots.chunked(ACROSS), key = { "$title/${it.first().spot.key}/${it.first().spot.index}" }) { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (each in row) SwatchTile(each, Modifier.weight(1f)) { onSpot(each.spot) }
                        repeat(ACROSS - row.size) { Box(Modifier.weight(1f)) }
                    }
                }
            }
        }
        BottomBar {
            state.problem?.let { Notice(it) }
            val named = state.nameProblem == null
            ActionButton(
                when {
                    !named -> "Fix the name to save"
                    state.changed -> "Save theme"
                    else -> "No changes yet"
                },
                onSave,
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                enabled = named && state.changed
            )
        }
    }
}

/** A colour and its name. A press opens it. */
@Composable
private fun SwatchTile(colour: SpotColour, modifier: Modifier, onClick: () -> Unit) {
    val spoken = "${colour.spot.label}, ${colour.value}"
    Column(
        modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick)
            .clearAndSetSemantics { contentDescription = spoken },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Swatch(colour.value, Modifier.fillMaxWidth().height(48.dp))
        Text(
            colour.spot.label,
            style = Type.tiny,
            color = colors.foreground,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
    }
}

/** A block of one colour. One that isn't a colour stays empty. */
@Composable
fun Swatch(value: String, modifier: Modifier) {
    val shape = RoundedCornerShape(12.dp)
    val fill = hexColor(value)
    Box(modifier.clip(shape).background(fill ?: colors.muted).border(1.dp, colors.input, shape))
}
