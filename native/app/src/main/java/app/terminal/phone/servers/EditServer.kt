package app.terminal.phone.servers

import app.terminal.phone.Net
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import androidx.compose.material3.RadioButton

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

@Composable
fun EditServer(servers: Servers, id: String, onDone: () -> Unit) {
    val old = remember { servers.find(id) }
    var name by rememberSaveable { mutableStateOf(old?.name.orEmpty()) }
    var host by rememberSaveable { mutableStateOf(old?.host.orEmpty()) }
    var port by rememberSaveable { mutableStateOf(old?.port?.takeIf { it != 0 }?.toString().orEmpty()) }
    var group by rememberSaveable { mutableStateOf(old?.group.orEmpty()) }
    var jump by rememberSaveable { mutableStateOf(old?.jumps?.firstOrNull().orEmpty()) }
    var user by rememberSaveable { mutableStateOf(old?.user.orEmpty()) }
    // Not saveable: a private key has no business in the state Android writes out.
    var key by remember { mutableStateOf("") }
    val number = if (port.isBlank()) 0 else port.toIntOrNull()?.takeIf { it in 1..65535 }
    val ready = host.isNotBlank() && user.isNotBlank() && number != null

    Screen(
        if (old == null) "Add server" else "Edit server",
        onBack = onDone,
        actions = {
            TextButton(enabled = ready, onClick = {
                val server = (old ?: Saved()).copy(name = name.trim(), host = host.trim(), port = number!!, user = user.trim(), group = group.trim(), jumps = if (jump == (old?.jumps?.firstOrNull().orEmpty())) old?.jumps.orEmpty() else listOfNotNull(jump.ifEmpty { null }))
                servers.put(server, key)
                // The next use logs in with what was saved.
                Net.forget(server.id)
                onDone()
            }) { Text("Save") }
        },
    ) {
        Column(Modifier.imePadding(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            val exact = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next)
            val whole = Modifier.fillMaxWidth()
            OutlinedTextField(host, { host = it }, whole, label = { Text("Host") }, singleLine = true, keyboardOptions = exact.copy(keyboardType = KeyboardType.Uri))
            OutlinedTextField(user, { user = it }, whole, label = { Text("User") }, singleLine = true, keyboardOptions = exact)
            OutlinedTextField(port, { port = it }, whole, label = { Text("Port (22)") }, singleLine = true, isError = number == null, keyboardOptions = exact.copy(keyboardType = KeyboardType.Number))
            OutlinedTextField(name, { name = it }, whole, label = { Text("Name (optional)") }, singleLine = true)
            OutlinedTextField(group, { group = it }, whole, label = { Text("Group (optional)") }, singleLine = true)
            val others = servers.all.filter { it.id != old?.id }
            if (others.isNotEmpty()) Group("Connect through") {
                ListRow("Nothing", divider = false, onClick = { jump = "" }, trailing = { RadioButton(jump.isEmpty(), { jump = "" }) })
                for (other in others) ListRow(other.title, other.address, onClick = { jump = other.id }, trailing = { RadioButton(jump == other.id, { jump = other.id }) })
            }
            OutlinedTextField(
                key, { key = it }, whole,
                label = { Text(if (old?.identityFiles.isNullOrEmpty()) "Private key (optional)" else "Replace private key") },
                supportingText = { Text("Without a key you are asked for the password.") },
                minLines = 3, maxLines = 6,
                keyboardOptions = exact.copy(keyboardType = KeyboardType.Password, imeAction = ImeAction.Default),
            )
        }
    }
}
