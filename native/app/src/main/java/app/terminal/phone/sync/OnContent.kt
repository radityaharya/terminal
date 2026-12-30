package app.terminal.phone.sync

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.keys.kindName
import app.terminal.phone.settings.rememberTick
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.CircleAlert
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Download
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lock
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Power
import com.composables.icons.lucide.QrCode
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.RotateCcw
import com.composables.icons.lucide.ShieldCheck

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
    Screen("Sync", onBack = actions.back) {
        state.problem?.let { Notice(it) }
        Status(on, state.busy, actions)
        if (on.needKeys > 0) NeedKeys(on, actions)
        Keys(on, actions)
        Group("This bucket") {
            Address(on.address) { actions.copy("https://${on.address}") }
            ListRow("Show the setup code", "Adds another device", Lucide.QrCode, onClick = {
                actions.open(SyncSheet.Code)
            })
            ListRow("Replace the API token", icon = Lucide.ShieldCheck, onClick = { actions.open(SyncSheet.Token) })
            ListRow("Change the passphrase", icon = Lucide.Lock, onClick = { actions.open(SyncSheet.Passphrase) })
        }
        Group {
            ListRow("Turn off on this phone", "Nothing is deleted, here or there", Lucide.Power, divider = false, onClick = {
                actions.open(SyncSheet.TurnOff)
            })
            ListRow(
                "Start over",
                "Replaces the synced data with what is on this phone",
                Lucide.RotateCcw,
                iconTint = colors.destructive,
                onClick = { actions.open(SyncSheet.StartOver) }
            )
        }
    }
}

/** Whether all is well, when it last was, and the way to fix it when it isn't. */
@Composable
private fun Status(on: OnState, busy: Boolean, actions: OnActions) {
    Card {
        val bad = on.trouble != null && !on.syncing
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            val icon = when {
                on.syncing -> Lucide.RefreshCw
                bad -> Lucide.CircleAlert
                else -> Lucide.CircleCheck
            }
            val tint = when {
                on.syncing -> colors.foreground
                bad -> colors.destructive
                else -> colors.success
            }
            Icon(icon, null, Modifier.size(28.dp), tint = tint)
            Text(
                when {
                    on.syncing -> "Syncing…"
                    bad -> "Couldn’t sync"
                    on.lastSync == null -> "Sync is on"
                    else -> "Synced ${on.lastSync}"
                },
                style = Type.headline,
                color = colors.foreground
            )
        }
        on.trouble?.let { Text(it, style = Type.body, color = colors.destructive) }
        if (bad && on.lastSync != null) Text("Last synced ${on.lastSync}", style = Type.small, color = colors.mutedForeground)
        Text(
            "Bucket ${on.bucket}",
            style = Type.small,
            color = colors.mutedForeground,
            maxLines = 1,
            overflow = TextOverflow.MiddleEllipsis
        )
        val (label, fix) = when (on.troubleCode) {
            "vault_changed", "vault_gone" -> "Join again" to actions.joinAgain
            "refused" -> "Enter a new token" to { actions.open(SyncSheet.Token) }
            "damaged" -> "Start over" to { actions.open(SyncSheet.StartOver) }
            null -> "Sync now" to actions.syncNow
            else -> "Try again" to actions.syncNow
        }
        ActionButton(
            label,
            fix,
            Modifier.fillMaxWidth(),
            if (on.troubleCode == null) ButtonKind.Secondary else ButtonKind.Primary,
            enabled = !on.syncing && !busy,
            icon = if (on.troubleCode == null) Lucide.RefreshCw else null
        )
    }
}

/** The whole address, in as many lines as it takes. */
@Composable
private fun Address(address: String, onCopy: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClickLabel = "Copy", onClick = onCopy)
            .padding(start = 16.dp, top = 12.dp, bottom = 12.dp, end = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Column(Modifier.weight(1f)) {
            Text("Address", style = Type.strong, color = colors.foreground)
            Text("https://$address", style = Type.mono.copy(fontSize = 12.sp, lineHeight = 18.sp), color = colors.mutedForeground)
        }
        Icon(Lucide.Copy, "Copy the address", Modifier.size(20.dp), tint = colors.foreground)
    }
}

@Composable
private fun NeedKeys(on: OnState, actions: OnActions) {
    val one = on.needKeys == 1
    // While something is wrong, fixing that is the one main thing to do.
    val kind = if (on.trouble == null) ButtonKind.Primary else ButtonKind.Secondary
    Card(if (one) "1 host needs a key" else "${on.needKeys} hosts need a key") {
        Text(
            if (one) "The key it signs in with isn’t on this phone yet." else "The keys they sign in with aren’t on this phone yet.",
            style = Type.small,
            color = colors.mutedForeground
        )
        if (on.keys) {
            ActionButton(
                "Get keys from sync",
                { actions.open(SyncSheet.BucketKeys) },
                Modifier.fillMaxWidth(),
                kind,
                icon = Lucide.Download
            )
        } else {
            ActionButton("Turn on key sync", { actions.chooseKeys(true) }, Modifier.fillMaxWidth(), kind)
        }
        ActionButton("Add a key from a file", actions.addKeys, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun Keys(on: OnState, actions: OnActions) {
    val tick = rememberTick()
    val flip = { change: () -> Unit ->
        tick()
        change()
    }
    Group("SSH keys") {
        ListRow(
            "Sync SSH keys",
            "Keys you pick are encrypted on this phone and copied to your bucket.",
            divider = false,
            onClick = { flip { actions.chooseKeys(!on.keys) } },
            trailing = { Switch(on.keys, { flip { actions.chooseKeys(it) } }) }
        )
        if (on.keys) {
            for (key in on.localKeys) {
                ListRow(
                    key.name,
                    "${if (key.picked) "Synced" else "Only on this phone"} · ${kindName(key.kind)}",
                    Lucide.KeyRound,
                    onClick = { flip { actions.chooseKey(key.fingerprint, !key.picked) } },
                    trailing = { Switch(key.picked, { flip { actions.chooseKey(key.fingerprint, it) } }) }
                )
            }
            ListRow(
                "Keys from your other devices",
                "Save one to this phone",
                Lucide.Download,
                onClick = { actions.open(SyncSheet.BucketKeys) }
            )
        }
    }
}
