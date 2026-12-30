package app.terminal.phone.keys

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.sync.BucketKey
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.Fab
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.RefreshCw

private const val NAMED = 2

/** “Used by web-01, db-01 and 3 more”. */
internal fun usedBy(servers: List<String>): String = when {
    servers.isEmpty() -> "Not picked for any host"
    servers.size <= NAMED -> "Used by ${servers.joinToString(" and ")}"
    else -> "Used by ${servers.take(NAMED).joinToString(", ")} and ${servers.size - NAMED} more"
}

@Composable
fun KeysContent(
    state: KeysState,
    onBack: () -> Unit,
    onAdd: () -> Unit,
    onOpen: (KeyItem) -> Unit,
    onSync: () -> Unit,
    onRetry: () -> Unit,
    onSave: (BucketKey) -> Unit
) {
    val keys = state.keys
    Screen(
        "SSH keys",
        onBack = onBack,
        scroll = false,
        fab = if (keys.isNullOrEmpty()) null else ({ Fab(Lucide.Plus, "Add a key", onAdd) })
    ) {
        LazyColumn(
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            state.problem?.let { problem -> item(key = "problem") { Notice(problem, retry = onRetry) } }
            when {
                keys == null -> item(key = "loading") { Skeleton(4) }

                // Keys that couldn't be read aren't missing, so nothing is offered in their place.
                keys.isEmpty() && state.problem != null -> Unit

                keys.isEmpty() -> item(key = "empty") {
                    Empty("No keys yet", "Add the private key you sign in with. It stays on this phone.") {
                        ActionButton("Add a key", onAdd, Modifier.padding(top = 8.dp).fillMaxWidth(), icon = Lucide.Plus)
                    }
                }

                else -> items(keys, key = { it.key.path }) { item ->
                    Group {
                        ListRow(
                            item.key.name,
                            "${item.key.about} · ${shortPrint(item.key.fingerprint)}\n${usedBy(item.usedBy)}",
                            Lucide.KeyRound,
                            divider = false,
                            tile = true,
                            onClick = { onOpen(item) }
                        )
                    }
                }
            }
            fromSync(state.sync, onSync, onRetry, onSave)
        }
    }
}

private fun LazyListScope.fromSync(from: FromSync, onSync: () -> Unit, onRetry: () -> Unit, onSave: (BucketKey) -> Unit) {
    if (from == FromSync.Hidden || (from is FromSync.Offer && from.keys.isEmpty())) return
    item(key = "from-sync") {
        Text("From sync", Modifier.padding(start = 4.dp, top = 16.dp), style = Type.label, color = colors.mutedForeground)
    }
    when (from) {
        FromSync.Off -> item(key = "off") {
            Group {
                ListRow(
                    "Bring keys from your computer",
                    "Key sync is off on this phone",
                    Lucide.RefreshCw,
                    divider = false,
                    tile = true,
                    onClick = onSync
                )
            }
        }

        FromSync.Looking -> item(key = "looking") { Skeleton(1) }

        is FromSync.Failed -> item(key = "failed") { Notice(from.why, retry = onRetry) }

        is FromSync.Offer -> items(from.keys, key = { "sync ${it.fingerprint}" }) { key ->
            Group {
                ListRow(
                    key.name.ifEmpty { shortPrint(key.fingerprint) },
                    if (from.saving == key.fingerprint) {
                        "Saving…"
                    } else {
                        "${kindName(key.kind)} · ${shortPrint(key.fingerprint)}\nTap to save on this phone"
                    },
                    Lucide.Download,
                    divider = false,
                    tile = true,
                    onClick = { onSave(key) },
                    trailing = {}
                )
            }
        }

        FromSync.Hidden -> Unit
    }
}
