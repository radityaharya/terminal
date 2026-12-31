package app.terminal.phone.servers

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.ui.IconAction
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.edged
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Settings2
import com.composables.icons.lucide.X

/** With the margins around it. */
val PROMPT_HEIGHT = 68.dp

/** The line at the foot of Home that finds a host or takes an address, under the thumb and above the keyboard. */
@Composable
fun HostPrompt(query: String, actions: HostsActions) {
    Row(
        Modifier.fillMaxWidth().background(colors.background)
            .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars)).padding(horizontal = 12.dp, vertical = 8.dp)
            .edged().height(52.dp).padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        BasicTextField(
            query,
            actions.search,
            Modifier.weight(1f).semantics { contentDescription = HINT },
            singleLine = true,
            textStyle = Type.mono.copy(fontSize = 15.sp, color = colors.foreground),
            cursorBrush = SolidColor(colors.foreground),
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false,
                keyboardType = KeyboardType.Uri,
                imeAction = ImeAction.Go
            ),
            keyboardActions = KeyboardActions { actions.go() },
            decorationBox = { field -> Line(query.isEmpty(), field) }
        )
        if (query.isEmpty()) {
            IconAction(Lucide.Plus, "Add a host", { actions.add("") })
            IconAction(Lucide.Settings2, "Settings", actions.settings)
        } else {
            IconAction(Lucide.X, "Clear", { actions.search("") }, colors.mutedForeground)
        }
    }
}

private const val HINT = "host or user@host"

@Composable
private fun Line(empty: Boolean, field: @Composable () -> Unit) {
    // As high as the bar, so that a tap anywhere on it starts typing.
    Row(Modifier.fillMaxHeight(), verticalAlignment = Alignment.CenterVertically) {
        Icon(Lucide.ChevronRight, null, Modifier.padding(start = 4.dp, end = 16.dp).size(20.dp), tint = colors.foreground)
        Box(Modifier.weight(1f)) {
            if (empty) {
                Text(
                    HINT,
                    style = Type.mono.copy(fontSize = 15.sp),
                    color = colors.mutedForeground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            field()
        }
    }
}
