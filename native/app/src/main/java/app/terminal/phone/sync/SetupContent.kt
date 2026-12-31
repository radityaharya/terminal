package app.terminal.phone.sync

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.LineField
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Standing
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.Word
import app.terminal.phone.ui.Words
import app.terminal.phone.ui.colors

/** The fewest characters the core takes for a passphrase. */
const val SHORTEST_PASSPHRASE = 12

internal val secretly = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password)

class SetupActions(
    val back: () -> Unit = {},
    val scan: () -> Unit = {},
    val paste: () -> Unit = {},
    val connect: (address: String, token: String) -> Unit = { _, _ -> },
    val unlock: (String) -> Unit = {},
    val retyped: () -> Unit = {},
    val makePassphrase: suspend () -> String = { "" },
    val confirm: () -> Unit = {}
)

@Composable
fun LoadingContent(onBack: () -> Unit) {
    Screen("Sync", onBack = onBack) { Skeleton(4) }
}

@Composable
fun SetupContent(state: SyncUiState.Setup, actions: SetupActions, startByHand: Boolean = false) {
    val step = when (state.step) {
        SetupStep.Connect -> 1
        is SetupStep.Passphrase -> 2
        is SetupStep.Review -> 3
    }
    Screen("Sync", onBack = actions.back, subtitle = "Step $step of 3") {
        // By hand, what went wrong is shown beside the button that was pressed.
        if (state.step != SetupStep.Connect) state.problem?.let { Notice(it) }
        when (val now = state.step) {
            SetupStep.Connect -> Connect(state.busy, state.problem, actions, startByHand)

            is SetupStep.Passphrase -> if (now.make) {
                NewPassphrase(state.busy, actions)
            } else {
                OldPassphrase(state.busy, state.wrongPassphrase, actions)
            }

            is SetupStep.Review -> Review(now.preview, state.busy, actions)
        }
    }
}

@Composable
private fun Connect(busy: Boolean, problem: String?, actions: SetupActions, startByHand: Boolean) {
    var byHand by rememberSaveable { mutableStateOf(startByHand) }
    var address by rememberSaveable { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    if (!byHand) problem?.let { Notice(it) }
    Standing(
        "Set up sync",
        "Keeps your hosts, themes and settings the same on your phone and computer, encrypted, in your own Cloudflare R2 bucket."
    )
    if (!byHand) {
        Text(
            "On your computer, open Settings, Sync and show the setup code.",
            Modifier.padding(bottom = 8.dp),
            style = Type.body,
            color = colors.foreground
        )
        ActionButton("Scan QR code", actions.scan, Modifier.fillMaxWidth(), enabled = !busy)
        ActionButton("Paste setup code", actions.paste, Modifier.fillMaxWidth(), ButtonKind.Outline, enabled = !busy)
    } else {
        LineField(
            address,
            { address = it },
            "Bucket",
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
    if (busy) Loading("Connecting…")
    Words(listOf(Word(if (byHand) "Use a setup code" else "Set up by hand") { byHand = !byHand }))
}

@Composable
private fun Review(preview: SyncPreview, busy: Boolean, actions: SetupActions) {
    val lines = listOf(
        "Hosts to add here" to preview.arriving,
        "Hosts to send to the bucket" to preview.leaving,
        "Hosts to replace here" to preview.replaced,
        "Hosts that match" to preview.same,
        "Settings to replace here" to preview.settings
    ).filter { it.second.toInt() > 0 }
    Standing("Ready to turn on", "Nothing has changed yet. Turning sync on does this.")
    Group {
        for ((what, count) in lines) ListRow(what, value = "$count")
        if (lines.isEmpty()) ListRow("No hosts yet, here or in the bucket")
    }
    ActionButton(if (busy) "Turning on…" else "Turn on sync", actions.confirm, Modifier.fillMaxWidth(), enabled = !busy)
}
