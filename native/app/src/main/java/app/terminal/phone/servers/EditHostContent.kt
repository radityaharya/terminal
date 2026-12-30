package app.terminal.phone.servers

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Chips
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Waypoints

data class EditHostState(
    val form: HostForm,
    val adding: Boolean,
    val mayLackUser: Boolean = false,
    val groups: List<String> = emptyList(),
    val jumps: List<Host> = emptyList()
)

class EditHostActions(
    val back: () -> Unit = {},
    val edit: (HostForm) -> Unit = {},
    val pickKey: () -> Unit = {},
    val pickJump: () -> Unit = {},
    val save: (connect: Boolean) -> Unit = {}
)

@Composable
fun EditHostContent(state: EditHostState, actions: EditHostActions = EditHostActions()) {
    val missing = state.form.missing(state.mayLackUser)
    Screen(
        if (state.adding) "Add host" else "Edit host",
        onBack = actions.back,
        bottom = {
            if (missing != null) Text(missing, style = Type.small, color = colors.mutedForeground)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ActionButton("Save", { actions.save(false) }, Modifier.weight(1f), ButtonKind.Secondary, missing == null)
                ActionButton("Save and connect", { actions.save(true) }, Modifier.weight(1.6f), enabled = missing == null)
            }
        }
    ) {
        Where(state, actions.edit)
        Group("Sign in") {
            val key = state.form.key
            ListRow(
                key?.substringAfterLast('/') ?: "Automatic",
                if (key == null) "The server’s own key if it is here, then a password" else "SSH key on this phone",
                Lucide.KeyRound,
                divider = false,
                onClick = actions.pickKey
            )
        }
        Label(state, actions.edit)
        Group("Connect through") {
            val jump = state.jumps.firstOrNull { it.id == state.form.jump }
            ListRow(
                jump?.title ?: "Nothing",
                jump?.address ?: "Goes straight to the server",
                Lucide.Waypoints,
                divider = false,
                onClick = actions.pickJump
            )
        }
    }
}

private val exact = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next)

/** The address, user and port: what has to be there. */
@Composable
private fun Where(state: EditHostState, edit: (HostForm) -> Unit) {
    val form = state.form
    val address = remember { FocusRequester() }
    val user = remember { FocusRequester() }
    var inAddress by remember { mutableStateOf(false) }
    // A new host starts where there is something to type.
    LaunchedEffect(Unit) {
        if (state.adding && form.address.isEmpty()) {
            address.requestFocus()
        } else if (state.adding && form.user.isEmpty()) {
            user.requestFocus()
        }
    }
    Card {
        Field(
            form.address,
            { edit(form.withAddress(it)) },
            "Address",
            Modifier.focusRequester(address).onFocusChanged {
                if (inAddress && !it.hasFocus) edit(form.split())
                inAddress = it.hasFocus
            },
            options = exact.copy(keyboardType = KeyboardType.Uri),
            exact = true,
            hint = "example.com or user@host"
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Field(
                form.user,
                { edit(form.copy(user = it)) },
                "User",
                Modifier.weight(2f).focusRequester(user),
                options = exact,
                exact = true,
                hint = "root"
            )
            Field(
                form.port,
                { edit(form.copy(port = it.filter(Char::isDigit).take(5))) },
                "Port",
                Modifier.weight(1f),
                options = exact.copy(keyboardType = KeyboardType.Number),
                exact = true,
                hint = "22",
                problem = "1 to 65535".takeIf { form.portNumber == null }
            )
        }
    }
}

/** How the host is found in the list. */
@Composable
private fun Label(state: EditHostState, edit: (HostForm) -> Unit) {
    val form = state.form
    val words = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next)
    Card {
        Field(form.name, { edit(form.copy(name = it)) }, "Name", options = words, hint = "Optional")
        Field(
            form.group,
            { edit(form.copy(group = it)) },
            "Group",
            options = words.copy(imeAction = ImeAction.Done),
            hint = "Optional"
        )
        // What is typed narrows the groups, until it is one of them.
        val typed = form.group.trim()
        val matching = state.groups.filter { typed in state.groups || it.contains(typed, ignoreCase = true) }
        if (matching.isNotEmpty()) {
            Chips(matching.map { it to it }, typed, { edit(form.copy(group = if (it == typed) "" else it)) })
        }
    }
}

/** Picks the host to go through. */
@Composable
fun JumpSheet(hosts: List<Host>, chosen: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    Sheet(onDismiss, "Connect through", "A server that can reach this one.") {
        Group {
            ListRow("Nothing", divider = false, onClick = { onPick("") }, trailing = { RadioButton(chosen.isEmpty(), { onPick("") }) })
            for (host in hosts) {
                ListRow(host.title, host.address, onClick = { onPick(host.id) }, trailing = {
                    RadioButton(chosen == host.id, { onPick(host.id) })
                })
            }
        }
        ActionButton("Cancel", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
