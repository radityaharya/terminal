package app.terminal.phone.terminal

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.terminal.phone.LocalGraph
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val SERVICE = "sudo"

/** Offers the saved password when sudo asks for it. Nothing is typed without a tap. */
@Composable
fun SudoBar(session: Session) {
    val graph = LocalGraph.current
    var saved by remember { mutableStateOf(graph.secrets.get(SERVICE, session.server.id)) }
    var changing by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().background(colors.panel).padding(start = 16.dp, end = 4.dp),
        horizontalArrangement = Arrangement.End,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text("sudo asks for a password", Modifier.weight(1f), style = Type.small, color = colors.mutedForeground)
        saved?.let { password -> TextButton(onClick = { session.send("$password\r") }) { Text("Fill in password") } }
        TextButton(onClick = { changing = true }) { Text(if (saved == null) "Save password" else "Change") }
    }
    if (changing) {
        var text by remember { mutableStateOf("") }
        Sheet({ changing = false }) {
            Field(text, { text = it }, "sudo password on ${session.server.title}", secret = true)
            Text("Sealed with this phone’s keystore and never synced.", style = Type.small, color = colors.mutedForeground)
            ActionButton("Save and fill in", {
                graph.secrets.set(SERVICE, session.server.id, text)
                saved = text
                changing = false
                session.send("$text\r")
            }, enabled = text.isNotEmpty())
            if (saved != null) {
                ActionButton("Remove the saved one", {
                    graph.secrets.set(SERVICE, session.server.id, null)
                    saved = null
                    changing = false
                }, kind = ButtonKind.Outline)
            }
        }
    }
}

/** Lines of the terminal that have what was typed, newest first. A tap copies one. */
@Composable
fun FindSheet(session: Session, onClose: () -> Unit) {
    val graph = LocalGraph.current
    var query by remember { mutableStateOf("") }
    val found = remember(query) { if (query.isBlank()) emptyList() else session.transcript.find(query) }
    Sheet(onClose) {
        Field(query, { query = it }, "Find in this terminal")
        if (query.isNotBlank() && found.isEmpty()) Text("Nothing found", style = Type.body, color = colors.mutedForeground)
        LazyColumn(Modifier.heightIn(max = 360.dp)) {
            items(found) { line ->
                Text(
                    line,
                    Modifier.fillMaxWidth().clickable {
                        graph.copy(line)
                        onClose()
                    }.padding(vertical = 14.dp),
                    style = Type.mono,
                    color = colors.foreground
                )
            }
        }
    }
}

/** A tapped link. One that points at the server's own machine goes through a forwarded port. */
@Composable
fun LinkSheet(session: Session, link: String, onClose: () -> Unit) {
    val graph = LocalGraph.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    val uri = remember(link) { Uri.parse(if ("://" in link) link else "http://$link") }
    val local = uri.host in listOf("localhost", "127.0.0.1", "0.0.0.0")
    val web = uri.scheme == "http" || uri.scheme == "https"
    fun open(target: Uri) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, target)) }
            .onSuccess { onClose() }
            .onFailure { error = "No app on this phone opens that." }
    }
    Sheet(onClose) {
        Text(link, style = Type.mono, color = colors.foreground)
        error?.let { Notice(it) }
        if (local && web) {
            ActionButton("Open through ${session.server.title}", {
                scope.launch {
                    runCatching {
                        withContext(Dispatchers.IO) {
                            session.forward(
                                uri.port.takeIf { it > 0 } ?: if (uri.scheme ==
                                    "https"
                                ) {
                                    443
                                } else {
                                    80
                                }
                            )
                        }
                    }
                        .onSuccess { port -> open(uri.buildUpon().encodedAuthority("127.0.0.1:$port").build()) }
                        .onFailure { error = it.message }
                }
            })
        } else if (web) {
            ActionButton("Open", { open(uri) })
        }
        ActionButton("Copy", {
            graph.copy(link)
            onClose()
        }, kind = ButtonKind.Outline)
    }
}
