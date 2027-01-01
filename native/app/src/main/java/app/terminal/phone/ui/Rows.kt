package app.terminal.phone.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.docker.then
import app.terminal.phone.monitor.title
import app.terminal.phone.settings.rememberTick
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide

/** A state before a name, as a block like the terminal's cursor. `label` says it to a screen reader. */
class Dot(val color: Color, val label: String)

@Composable
fun Cursor(dot: Dot) {
    Box(Modifier.size(8.dp, 17.dp).background(dot.color).semantics { contentDescription = dot.label })
}

/** Where the rows of a list that fills a page have their text, inside its [listPadding]. */
val ROW_MARGIN = 16.dp

/** A name over the rows that follow it in a list, and one thing about them all at the end. */
@Composable
fun SectionTitle(
    title: String,
    note: String? = null,
    noteColor: Color = colors.mutedForeground,
    onClickLabel: String? = null,
    onClick: (() -> Unit)? = null
) {
    val press = if (onClick == null) Modifier else Modifier.clickable(onClickLabel = onClickLabel, role = Role.Button, onClick = onClick)
    Row(
        Modifier.fillMaxWidth().then(press).heightIn(min = 48.dp).padding(start = ROW_MARGIN, end = ROW_MARGIN, top = 16.dp, bottom = 4.dp),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            title,
            Modifier.weight(1f).semantics { heading() },
            style = Type.label,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.MiddleEllipsis
        )
        if (note != null) Text(note, style = Type.small, color = noteColor, maxLines = 1)
    }
}

/** How a whole page stands, in a word or two, with a sentence about it. */
@Composable
fun Standing(title: String, detail: String? = null, color: Color = colors.foreground) {
    Column(Modifier.padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = Type.title, color = color)
        if (detail != null) Text(detail, style = Type.body, color = colors.mutedForeground)
    }
}

/** From this text size on, what is beside each other no longer fits. */
private const val LARGE_TEXT = 1.3f

@Composable
fun isLargeText() = LocalDensity.current.fontScale >= LARGE_TEXT

private val LABEL_WIDTH = 92.dp

/** A label on the left and what it stands for on the right, in as many lines as it takes. */
@Composable
fun Labelled(label: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val name = @Composable { width: Modifier -> Text(label, width, style = Type.small, color = colors.mutedForeground) }
    if (isLargeText()) {
        Column(modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 8.dp)) {
            name(Modifier)
            content()
        }
    } else {
        Row(
            modifier.fillMaxWidth().heightIn(min = 48.dp).padding(vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            name(Modifier.width(LABEL_WIDTH).alignByBaseline())
            Box(Modifier.weight(1f).alignByBaseline()) { content() }
        }
    }
}

/** Something known, by its [Labelled] name. */
@Composable
fun Fact(label: String, value: String, color: Color = colors.foreground) = Labelled(label, Modifier.semantics(true) {}) {
    Text(value, style = Type.body, color = color)
}

/** Something that is on or off. All of the row flips it. */
@Composable
fun SwitchRow(title: String, on: Boolean, about: String? = null, onChange: (Boolean) -> Unit) {
    val tick = rememberTick()
    Row(
        Modifier.fillMaxWidth().toggleable(on, role = Role.Switch) {
            tick()
            onChange(it)
        }.heightIn(min = 48.dp).padding(horizontal = ROW_MARGIN),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
            Text(title, style = Type.strong, color = colors.foreground, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
            if (about != null) Text(about, style = Type.small, color = colors.mutedForeground)
        }
        Switch(on, null)
    }
}

/** One of a few to take, as rows. The one in use has a tick. */
@Composable
fun Choices(options: List<Pair<String, String>>, value: String, onChange: (String) -> Unit) {
    val tick = rememberTick()
    Group {
        for ((key, label) in options) {
            val on = key == value
            Row(
                Modifier.fillMaxWidth().selectable(on, role = Role.RadioButton) {
                    if (!on) tick()
                    onChange(key)
                }.heightIn(min = 48.dp).padding(horizontal = ROW_MARGIN),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    label,
                    Modifier.weight(1f),
                    style = if (on) Type.heading else Type.body,
                    color = colors.foreground,
                    maxLines = 1,
                    overflow = TextOverflow.MiddleEllipsis
                )
                if (on) Icon(Lucide.Check, null, Modifier.size(20.dp), tint = colors.foreground)
            }
        }
    }
}

/** [Choices] in a sheet that goes once one is taken. */
@Composable
fun ChoiceSheet(title: String, options: List<Pair<String, String>>, value: String, onDismiss: () -> Unit, onChange: (String) -> Unit) {
    Sheet(onDismiss, title) {
        Choices(options, value) {
            onDismiss()
            onChange(it)
        }
    }
}

/** What to run on a server, copied by a tap. A command reads from left to right in every language. */
@Composable
fun ServerCommand(command: String, onCopy: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().edged().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            command,
            Modifier.weight(1f).padding(vertical = 14.dp),
            style = Type.mono.copy(textDirection = TextDirection.Ltr),
            color = colors.foreground
        )
        IconAction(Lucide.Copy, "Copy the command", { onCopy(command) })
    }
}

fun plural(count: Int, thing: String) = if (count == 1) "1 $thing" else "$count ${thing}s"

/** Why what is typed at the foot of a page can’t be used, over it. */
@Composable
fun PromptProblem(text: String) = Text(
    text,
    Modifier.padding(horizontal = 12.dp).semantics {
        liveRegion = LiveRegionMode.Polite
    },
    colors.destructive,
    style = Type.small
)
