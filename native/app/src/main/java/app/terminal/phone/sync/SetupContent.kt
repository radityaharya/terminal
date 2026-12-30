package app.terminal.phone.sync

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.ArrowDownToLine
import com.composables.icons.lucide.ArrowUpFromLine
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.ChevronUp
import com.composables.icons.lucide.ClipboardPaste
import com.composables.icons.lucide.Equal
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.QrCode
import com.composables.icons.lucide.Replace
import com.composables.icons.lucide.SlidersHorizontal
import kotlinx.coroutines.launch

/** The fewest characters the core takes for a passphrase. */
const val SHORTEST_PASSPHRASE = 12

internal val secretly = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password)

class SetupActions(
    val back: () -> Unit = {},
    val scan: () -> Unit = {},
    val paste: () -> Unit = {},
    val connect: (address: String, token: String) -> Unit = { _, _ -> },
    val unlock: (String) -> Unit = {},
    val makePassphrase: suspend () -> String = { "" },
    val confirm: () -> Unit = {}
)

@Composable
fun LoadingContent(onBack: () -> Unit) {
    Screen("Sync", onBack = onBack) { Skeleton(4) }
}

@Composable
fun SetupContent(state: SyncUiState.Setup, actions: SetupActions, startByHand: Boolean = false) {
    Screen("Sync", onBack = actions.back) {
        Steps(
            when (state.step) {
                SetupStep.Connect -> 0
                is SetupStep.Passphrase -> 1
                is SetupStep.Review -> 2
            }
        )
        // By hand, what went wrong is shown beside the button that was pressed.
        if (state.step != SetupStep.Connect) state.problem?.let { Notice(it) }
        when (val step = state.step) {
            SetupStep.Connect -> Connect(state.busy, state.problem, actions, startByHand)
            is SetupStep.Passphrase -> if (step.make) NewPassphrase(state.busy, actions) else OldPassphrase(state.busy, actions)
            is SetupStep.Review -> Review(step.preview, state.busy, actions)
        }
    }
}

private val STEPS = listOf("Connect", "Passphrase", "Review")

/** Which of the three steps this is. */
@Composable
private fun Steps(current: Int) {
    val spoken = "Step ${current + 1} of ${STEPS.size}: ${STEPS[current]}"
    Row(
        Modifier.fillMaxWidth().clearAndSetSemantics { contentDescription = spoken },
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        STEPS.forEachIndexed { index, name ->
            val reached = index <= current
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(
                    Modifier.fillMaxWidth().heightIn(min = 4.dp).clip(CircleShape)
                        .background(if (reached) colors.foreground else colors.muted)
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (index < current) Icon(Lucide.Check, null, Modifier.size(14.dp), tint = colors.foreground)
                    Text(
                        "${index + 1}. $name",
                        style = if (index == current) Type.label else Type.tiny,
                        color = if (reached) colors.foreground else colors.mutedForeground,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
private fun Connect(busy: Boolean, problem: String?, actions: SetupActions, startByHand: Boolean) {
    var byHand by rememberSaveable { mutableStateOf(startByHand) }
    var address by rememberSaveable { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    if (!byHand) problem?.let { Notice(it) }
    Text(
        "Keeps your hosts, themes and settings the same on your phone and computer, encrypted, " +
            "in your own Cloudflare R2 bucket.",
        style = Type.body,
        color = colors.mutedForeground
    )
    ScanButton(!busy, actions.scan)
    ActionButton(
        "Paste setup code",
        actions.paste,
        Modifier.fillMaxWidth().heightIn(min = 56.dp),
        ButtonKind.Secondary,
        enabled = !busy,
        icon = Lucide.ClipboardPaste
    )
    if (busy) Loading("Connecting…")
    Group {
        ListRow(
            "Set up by hand",
            "With a bucket address and API token",
            Lucide.SlidersHorizontal,
            divider = false,
            onClick = { byHand = !byHand },
            trailing = {
                Icon(
                    if (byHand) Lucide.ChevronUp else Lucide.ChevronDown,
                    if (byHand) "Close" else "Open",
                    Modifier.padding(end = 8.dp).size(18.dp),
                    tint = colors.mutedForeground
                )
            }
        )
    }
    if (byHand) {
        Card {
            Field(
                address,
                { address = it },
                "Bucket address",
                options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri),
                hint = "https://…r2.cloudflarestorage.com/…"
            )
            Field(token, { token = it }, "API token", options = secretly, secret = true)
            Text(
                "The token needs Object Read & Write, for this bucket only. It is sealed with this phone’s keystore.",
                style = Type.small,
                color = colors.mutedForeground
            )
            problem?.let { Notice(it) }
            ActionButton(
                "Connect",
                { actions.connect(address.trim(), token.trim()) },
                Modifier.fillMaxWidth(),
                enabled = !busy && address.isNotBlank() && token.isNotBlank()
            )
        }
    }
}

/** The quickest way in, so it is the biggest thing on the screen. */
@Composable
private fun ScanButton(enabled: Boolean, onClick: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(colors.brand)
            .clickable(enabled, role = Role.Button, onClick = onClick).padding(horizontal = 16.dp, vertical = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(Lucide.QrCode, null, Modifier.size(56.dp), tint = colors.brandForeground)
        Text("Scan QR code", style = Type.headline, color = colors.brandForeground)
        Text(
            "On your computer, open Settings, Sync and show the setup code.",
            style = Type.small,
            color = colors.brandForeground,
            textAlign = TextAlign.Center
        )
    }
}

@Composable
private fun OldPassphrase(busy: Boolean, actions: SetupActions) {
    var passphrase by remember { mutableStateOf("") }
    val go = { if (!busy && passphrase.isNotEmpty()) actions.unlock(passphrase) }
    Text(
        "This bucket already has synced data. Enter the passphrase you chose on your first device.",
        style = Type.body,
        color = colors.mutedForeground
    )
    Field(passphrase, { passphrase = it }, "Passphrase", options = secretly, secret = true, onDone = go)
    ActionButton(
        if (busy) "Unlocking…" else "Continue",
        go,
        Modifier.fillMaxWidth(),
        enabled = !busy && passphrase.isNotEmpty()
    )
}

@Composable
private fun NewPassphrase(busy: Boolean, actions: SetupActions) {
    var passphrase by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var made by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val good = passphrase.length >= SHORTEST_PASSPHRASE && passphrase == again
    Text(
        "Choose a passphrase. Your other devices need it to join, and nobody can recover it.",
        style = Type.body,
        color = colors.mutedForeground
    )
    val shown = made
    if (shown != null) {
        Card("Write this down") { Text(shown, style = Type.headline, color = colors.foreground) }
    } else {
        Field(
            passphrase,
            { passphrase = it },
            "New passphrase",
            options = secretly,
            secret = true,
            problem = if (passphrase.isNotEmpty() && passphrase.length < SHORTEST_PASSPHRASE) {
                "${SHORTEST_PASSPHRASE - passphrase.length} more characters"
            } else {
                null
            }
        )
    }
    Field(
        again,
        { again = it },
        "The same passphrase again",
        options = secretly,
        secret = true,
        problem = if (again.isNotEmpty() && !passphrase.startsWith(again)) "These don’t match yet." else null,
        onDone = { if (good && !busy) actions.unlock(passphrase) }
    )
    ActionButton(
        if (busy) "Working…" else "Continue",
        { actions.unlock(passphrase) },
        Modifier.fillMaxWidth(),
        enabled = !busy && good
    )
    ActionButton(
        if (shown == null) "Make one for me" else "Type my own",
        {
            again = ""
            if (shown == null) {
                scope.launch {
                    passphrase = actions.makePassphrase()
                    made = passphrase
                }
            } else {
                passphrase = ""
                made = null
            }
        },
        Modifier.fillMaxWidth(),
        ButtonKind.Outline,
        enabled = !busy
    )
}

private data class Change(val icon: ImageVector, val title: String, val detail: String? = null)

private fun hosts(count: Int) = if (count == 1) "1 host" else "$count hosts"

@Composable
private fun Review(preview: SyncPreview, busy: Boolean, actions: SetupActions) {
    val synced = "The synced version replaces this phone’s."
    val lines = listOfNotNull(
        Change(Lucide.ArrowDownToLine, "${hosts(preview.arriving)} will be added").takeIf { preview.arriving > 0 },
        Change(Lucide.ArrowUpFromLine, "${hosts(preview.leaving)} will go to the bucket").takeIf { preview.leaving > 0 },
        Change(Lucide.Replace, "${hosts(preview.replaced)} will change", synced).takeIf { preview.replaced > 0 },
        Change(Lucide.Equal, "${hosts(preview.same)} already match").takeIf { preview.same > 0 },
        Change(Lucide.SlidersHorizontal, "Settings to change: ${preview.settings}", synced).takeIf { preview.settings > 0 }
    )
    Text("Nothing has changed yet. Turning sync on does this:", style = Type.body, color = colors.mutedForeground)
    if (lines.isEmpty()) {
        Card { Text("There are no hosts yet, here or in the bucket.", style = Type.body, color = colors.foreground) }
    } else {
        Group {
            lines.forEachIndexed { index, (icon, title, detail) ->
                ListRow(title, detail, icon, divider = index > 0, tile = true)
            }
        }
    }
    ActionButton(
        if (busy) "Turning on…" else "Turn on sync",
        actions.confirm,
        Modifier.fillMaxWidth().heightIn(min = 56.dp),
        enabled = !busy
    )
}
