package app.terminal.phone.keys

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.terminal.phone.sync.BucketKey
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.BottomBar
import app.terminal.phone.ui.Empty
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.ROW_MARGIN
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.SectionTitle
import app.terminal.phone.ui.Skeleton

private const val NAMED = 2

/** The hosts a key was picked for, by name while they fit at the end of a row. */
internal fun usedBy(servers: List<String>): String = when {
    servers.isEmpty() -> "Not used"
    servers.size <= NAMED -> servers.joinToString(", ")
    else -> "${servers.size} hosts"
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
    Screen("SSH keys", onBack = onBack, scroll = false) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 16.dp)) {
            state.problem?.let { problem -> item(key = "problem") { Notice(problem, retry = onRetry) } }
            when {
                keys == null -> item(key = "loading") { Skeleton(4, Modifier.padding(horizontal = ROW_MARGIN)) }

                // Keys that couldn't be read aren't missing, so nothing is offered in their place.
                keys.isEmpty() && state.problem != null -> Unit

                keys.isEmpty() -> item(key = "empty") {
                    Empty("No keys yet", "Make a key here or bring one you have. Private keys stay on this phone.")
                }

                else -> items(keys, key = { it.key.path }) { item ->
                    ListRow(item.key.name, value = usedBy(item.usedBy), onClick = { onOpen(item) })
                }
            }
            fromSync(state.sync, onSync, onRetry, onSave)
        }
        if (keys != null && (keys.isNotEmpty() || state.problem == null)) {
            BottomBar { ActionButton("Add a key", onAdd, Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp)) }
        }
    }
}

private fun LazyListScope.fromSync(from: FromSync, onSync: () -> Unit, onRetry: () -> Unit, onSave: (BucketKey) -> Unit) {
    if (from == FromSync.Hidden || (from is FromSync.Offer && from.keys.isEmpty())) return
    item(key = "from-sync") { SectionTitle("From sync") }
    when (from) {
        FromSync.Off -> item(key = "off") { ListRow("Bring keys from your computer", value = "Off", onClick = onSync) }

        FromSync.Looking -> item(key = "looking") { Skeleton(1, Modifier.padding(horizontal = ROW_MARGIN)) }

        is FromSync.Failed -> item(key = "failed") { Notice(from.why, retry = onRetry) }

        is FromSync.Offer -> items(from.keys, key = { "offer-${it.fingerprint}" }) { key ->
            ListRow(
                key.name.ifEmpty { shortPrint(key.fingerprint) },
                value = if (from.saving == key.fingerprint) "Saving…" else "Tap to save here",
                onClick = { onSave(key) }
            )
        }

        FromSync.Hidden -> Unit
    }
}
