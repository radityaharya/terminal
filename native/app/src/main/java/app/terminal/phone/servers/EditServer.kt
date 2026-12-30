package app.terminal.phone.servers

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.RadioButton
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
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.keys.PickKey
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Waypoints

@Composable
fun EditServer(servers: Servers, id: String, nav: Nav) {
    val graph = LocalGraph.current
    val old = remember { servers.find(id) }
    var name by rememberSaveable { mutableStateOf(old?.name.orEmpty()) }
    var host by rememberSaveable { mutableStateOf(old?.host.orEmpty()) }
    var port by rememberSaveable { mutableStateOf(old?.port?.takeIf { it != 0 }?.toString().orEmpty()) }
    var group by rememberSaveable { mutableStateOf(old?.group.orEmpty()) }
    val oldJump = old?.jumps?.firstOrNull().orEmpty()
    var jump by rememberSaveable { mutableStateOf(oldJump) }
    var user by rememberSaveable { mutableStateOf(old?.user.orEmpty()) }
    var key by rememberSaveable { mutableStateOf(old?.let { graph.profiles.serverKey(it.id) }) }
    var picking by remember { mutableStateOf("") }
    val number = if (port.isBlank()) 0 else port.toIntOrNull()?.takeIf { it in 1..65535 }
    // A synced server may leave the user to the ssh config of the computer it came from.
    val ready = host.isNotBlank() && (user.isNotBlank() || old?.user == "") && number != null
    val save = { connect: Boolean ->
        val server = (old ?: Saved()).copy(
            name = name.trim(),
            host = host.trim(),
            port = number!!,
            user = user.trim(),
            group = group.trim(),
            jumps = if (jump == oldJump) old?.jumps.orEmpty() else listOfNotNull(jump.ifEmpty { null })
        )
        servers.put(server)
        graph.profiles.chooseServerKey(server.id, key)
        // The next use logs in with what was saved.
        graph.connections.forget(server.id)
        nav.back()
        if (connect) nav.newTerminal(server.id)
    }

    Screen(
        if (old == null) "Add server" else "Edit server",
        onBack = nav::back,
        bottom = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ActionButton("Save", { save(false) }, Modifier.weight(1f), ButtonKind.Secondary, ready)
                ActionButton("Save and connect", { save(true) }, Modifier.weight(1.6f), enabled = ready)
            }
        }
    ) {
        val exact = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Next)
        Card {
            Field(host, {
                host = it
            }, "Address", options = exact.copy(keyboardType = KeyboardType.Uri), exact = true, hint = "192.168.1.10 or example.com")
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Field(user, { user = it }, "User", Modifier.weight(2f), options = exact, exact = true, hint = "root")
                Field(
                    port,
                    {
                        port = it
                    },
                    "Port",
                    Modifier.weight(1f),
                    options = exact.copy(keyboardType = KeyboardType.Number),
                    exact = true,
                    hint = "22",
                    problem = if (number ==
                        null
                    ) {
                        "1 to 65535"
                    } else {
                        null
                    }
                )
            }
        }
        Group("Sign in") {
            ListRow(
                key?.substringAfterLast('/') ?: "Automatic",
                if (key ==
                    null
                ) {
                    "The server’s own key if it is here, then a password"
                } else {
                    "SSH key on this phone"
                },
                Lucide.KeyRound,
                divider = false,
                onClick = {
                    picking =
                        "key"
                }
            )
        }
        Group("Connect through") {
            ListRow(
                servers.find(
                    jump
                )?.title ?: "Nothing",
                if (jump.isEmpty()) "Goes straight to the server" else "Jump host",
                Lucide.Waypoints,
                divider = false,
                onClick = {
                    picking =
                        "jump"
                }
            )
        }
        Card {
            Field(name, { name = it }, "Name", hint = "Optional")
            Field(group, { group = it }, "Group", hint = "Optional")
        }
    }
    when (picking) {
        "key" -> PickKey(key, { picking = "" }) {
            key = it
            picking = ""
        }

        "jump" -> Sheet({ picking = "" }, "Connect through", "A server that can reach this one.") {
            val choose = { to: String ->
                jump = to
                picking = ""
            }
            Group {
                ListRow("Nothing", divider = false, onClick = { choose("") }, trailing = { RadioButton(jump.isEmpty(), { choose("") }) })
                for (other in servers.all.filter { it.id != old?.id }) {
                    ListRow(other.title, other.address, onClick = {
                        choose(other.id)
                    }, trailing = { RadioButton(jump == other.id, { choose(other.id) }) })
                }
            }
        }
    }
}
