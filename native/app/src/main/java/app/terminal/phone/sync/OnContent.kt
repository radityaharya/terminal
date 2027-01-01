package app.terminal.phone.sync

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Standing
import app.terminal.phone.ui.SwitchRow
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.colors

class OnActions(
    val back: () -> Unit = {},
    val syncNow: () -> Unit = {},
    val joinAgain: () -> Unit = {},
    val chooseKeys: (Boolean) -> Unit = {},
    val chooseKey: (String, Boolean) -> Unit = { _, _ -> },
    /** To the screen where keys are added. */
    val addKeys: () -> Unit = {},
    val copy: (String) -> Unit = {},
    val open: (SyncSheet) -> Unit = {}
)

@Composable
fun OnContent(state: SyncUiState.On, actions: OnActions) {
    val on = state.on
    Screen("Sync", onBack = actions.back, bottom = { Remedy(on, state.busy, actions) }) {
        state.problem?.let { Notice(it) }
        val bad = on.trouble != null && !on.syncing
        val last = on.lastSync?.let { "Last synced $it." }
        Standing(
            when {
                on.syncing -> "Syncing…"
                bad -> "Couldn’t sync"
                else -> "Up to date"
            },
            if (bad) listOfNotNull(on.trouble, last).joinToString("\n") else last ?: "Sync is on.",
            if (bad) colors.destructive else colors.foreground
        )
        if (on.needKeys > 0) NeedKeys(on, actions)
        Keys(on, actions)
        Group("Bucket") {
            ListRow(on.bucket, "https://${on.address}", onClickLabel = "Copy the address", onClick = {
                actions.copy("https://${on.address}")
            })
            ListRow("Add another device", value = "Setup code", onClick = { actions.open(SyncSheet.Code) })
        }
        Words(
            listOf(
                Word("New API token") { actions.open(SyncSheet.Token) },
                Word("New passphrase") { actions.open(SyncSheet.Passphrase) },
                Word("Turn off here") { actions.open(SyncSheet.TurnOff) },
                Word("Start over", danger = true) { actions.open(SyncSheet.StartOver) }
            ),
            quiet = true
        )
    }
}

/** Syncs now, or puts right what is wrong. */
@Composable
private fun Remedy(on: OnState, busy: Boolean, actions: OnActions) {
    val (label, fix) = when (on.troubleCode) {
        "vault_changed", "vault_gone" -> "Join again" to actions.joinAgain
        "refused" -> "Enter a new token" to { actions.open(SyncSheet.Token) }
        "damaged" -> "Start over" to { actions.open(SyncSheet.StartOver) }
        null -> "Sync now" to actions.syncNow
        else -> "Try again" to actions.syncNow
    }
    ActionButton(label, fix, Modifier.fillMaxWidth(), enabled = !on.syncing && !busy)
}

@Composable
private fun NeedKeys(on: OnState, actions: OnActions) {
    val one = on.needKeys == 1
    Column {
        Text(if (one) "1 host needs a key" else "${on.needKeys} hosts need a key", style = Type.heading, color = colors.warning)
        Text(
            if (one) "The key it signs in with isn’t on this phone yet." else "The keys they sign in with aren’t on this phone yet.",
            style = Type.small,
            color = colors.mutedForeground
        )
        Words(
            listOf(
                if (on.keys) {
                    Word("Get from sync", main = true) { actions.open(SyncSheet.BucketKeys) }
                } else {
                    Word("Turn on key sync", main = true) { actions.chooseKeys(true) }
                },
                Word("Add from a file", onClick = actions.addKeys)
            )
        )
    }
}

@Composable
private fun Keys(on: OnState, actions: OnActions) {
    Group("SSH keys") {
        SwitchRow("Sync keys", on.keys, "The ones you pick are encrypted here, then copied to your bucket.", actions.chooseKeys)
        if (on.keys) {
            for (key in on.localKeys) SwitchRow(key.name, key.picked) { actions.chooseKey(key.fingerprint, it) }
            ListRow("From your other devices", value = "Save one here", onClick = { actions.open(SyncSheet.BucketKeys) })
        }
    }
}
