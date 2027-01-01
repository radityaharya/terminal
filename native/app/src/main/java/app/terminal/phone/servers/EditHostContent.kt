package app.terminal.phone.servers

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Chips
import app.terminal.phone.ui.Choices
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.LineChoice
import app.terminal.phone.ui.LineField
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors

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
    val save: () -> Unit = {}
)

@Composable
fun EditHostContent(state: EditHostState, actions: EditHostActions = EditHostActions()) {
    val missing = state.form.missing(state.mayLackUser)
    Screen(
        if (state.adding) "Add host" else "Edit host",
        onBack = actions.back,
        bottom = {
            if (missing != null) Text(missing, style = Type.small, color = colors.mutedForeground)
            ActionButton("Save", actions.save, Modifier.fillMaxWidth(), enabled = missing == null)
        }
    ) {
        Where(state, actions.edit)
        Listed(state, actions.edit)
        Part("Login") {
            LineChoice(state.form.key?.substringAfterLast('/') ?: "Automatic", "Key", actions.pickKey)
            LineChoice(state.jumps.firstOrNull { it.id == state.form.jump }?.title ?: NO_JUMP, "Through", actions.pickJump)
        }
    }
}

private const val NO_JUMP = "No other host"

@Composable
private fun Part(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column {
        Text(
            title,
            Modifier.padding(top = 12.dp, bottom = 4.dp).semantics {
                heading()
            },
            style = Type.label,
            color = colors.mutedForeground
        )
        content()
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
    Column {
        LineField(
            form.address,
            { edit(form.withAddress(it)) },
            "Address",
            Modifier.focusRequester(address).onFocusChanged {
                if (inAddress && !it.hasFocus) edit(form.split())
                inAddress = it.hasFocus
            },
            exact.copy(keyboardType = KeyboardType.Uri),
            "example.com or user@host"
        )
        LineField(form.user, { edit(form.copy(user = it)) }, "User", Modifier.focusRequester(user), exact, "root")
        LineField(
            form.port,
            { edit(form.copy(port = it.filter(Char::isDigit).take(5))) },
            "Port",
            options = exact.copy(keyboardType = KeyboardType.Number),
            hint = "22",
            problem = "A port is from 1 to 65535.".takeIf { form.portNumber == null }
        )
    }
}

/** How the host is found in the list. */
@Composable
private fun Listed(state: EditHostState, edit: (HostForm) -> Unit) {
    val form = state.form
    val words = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Next)
    Part("How it is listed") {
        LineField(form.name, { edit(form.copy(name = it)) }, "Name", options = words, hint = "Optional")
        LineField(form.group, { edit(form.copy(group = it)) }, "Group", options = words.copy(imeAction = ImeAction.Done), hint = "Optional")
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
    Sheet(onDismiss, "Connect through", "A host that can reach this one.") {
        Choices(listOf("" to NO_JUMP) + hosts.map { it.id to it.title }, chosen, onPick)
    }
}
