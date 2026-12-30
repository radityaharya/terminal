package app.terminal.phone.sync

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.unit.dp
import app.terminal.phone.keys.kindName
import app.terminal.phone.keys.shortPrint
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Skeleton
import app.terminal.phone.ui.Toasts
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import kotlinx.coroutines.launch
import uniffi.terminal_core.Picture

enum class SyncSheet { Code, Token, Passphrase, StartOver, TurnOff, BucketKeys }

@Composable
fun SyncSheetHost(sheet: SyncSheet, on: OnState, model: SyncViewModel, onDismiss: () -> Unit) {
    when (sheet) {
        SyncSheet.Code -> {
            val picture by produceState<Result<Picture?>?>(null) { value = Result.success(model.setupPicture()) }
            CodeSheet(picture, onDismiss)
        }

        SyncSheet.Token -> SecretSheet(SecretKind.Token, onDismiss, model::replaceToken)

        SyncSheet.Passphrase -> SecretSheet(SecretKind.Passphrase, onDismiss, model::changePassphrase)

        SyncSheet.StartOver -> SecretSheet(SecretKind.StartOver, onDismiss, model::startOver)

        SyncSheet.TurnOff -> Confirm(
            "Turn sync off?",
            "This phone forgets the bucket. Nothing is deleted, here or there.",
            "Turn off",
            onDismiss,
            onConfirm = model::turnOff
        )

        SyncSheet.BucketKeys -> BucketKeys(model, on.keys, onDismiss)
    }
}

enum class SecretKind(val title: String, val detail: String, val label: String, val action: String, val done: String) {
    Token(
        "Replace the API token",
        "It needs Object Read & Write for this bucket only.",
        "New API token",
        "Save token",
        "Token replaced"
    ),
    Passphrase(
        "Change the passphrase",
        "Devices that joined keep working. New ones need the new passphrase.",
        "New passphrase",
        "Change passphrase",
        "Passphrase changed"
    ),
    StartOver(
        "Start over?",
        "The synced data is replaced with what is on this phone. Every other device has to join again. This can’t be undone.",
        "New passphrase",
        "Start over",
        "Started over"
    )
}

/** Asks for one secret, and stays open with what went wrong. */
@Composable
private fun SecretSheet(kind: SecretKind, onDismiss: () -> Unit, save: suspend (String) -> String?) {
    var text by remember { mutableStateOf("") }
    var again by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    SecretContent(kind, text, { text = it }, again, { again = it }, busy, problem, onDismiss) {
        busy = true
        problem = null
        scope.launch {
            problem = save(text)
            busy = false
            if (problem == null) {
                Toasts.show(kind.done)
                onDismiss()
            }
        }
    }
}

@Composable
fun SecretContent(
    kind: SecretKind,
    text: String,
    onText: (String) -> Unit,
    /** A new passphrase is typed a second time, as nobody can recover one with a typo in it. */
    again: String,
    onAgain: (String) -> Unit,
    busy: Boolean,
    problem: String?,
    onDismiss: () -> Unit,
    onSave: () -> Unit
) {
    val token = kind == SecretKind.Token
    val long = text.length >= SHORTEST_PASSPHRASE
    val good = if (token) text.isNotBlank() else long && text == again
    Sheet(onDismiss, kind.title, kind.detail) {
        problem?.let { Notice(it) }
        Field(
            text,
            onText,
            kind.label,
            options = secretly,
            secret = true,
            problem = if (!token && text.isNotEmpty() && !long) "At least $SHORTEST_PASSPHRASE characters" else null
        )
        if (!token) {
            Field(
                again,
                onAgain,
                "The same passphrase again",
                options = secretly,
                secret = true,
                problem = if (!text.startsWith(again)) "These don’t match yet." else null,
                onDone = { if (good && !busy) onSave() }
            )
        }
        ActionButton(
            if (busy) "Working…" else kind.action,
            onSave,
            Modifier.fillMaxWidth(),
            if (kind == SecretKind.StartOver) ButtonKind.Destructive else ButtonKind.Primary,
            enabled = good && !busy
        )
        ActionButton("Cancel", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

/** The code as a QR picture. `picture` is null while it is made, and holds null when it can't be. */
@Composable
fun CodeSheet(picture: Result<Picture?>?, onDismiss: () -> Unit) {
    Sheet(onDismiss, "Setup code", "Scan it with the other device. It still asks for the passphrase.") {
        when {
            picture == null -> Loading("Making the code…")
            picture.getOrNull() == null -> Notice("Couldn’t make the setup code. Close this and try again.")
            else -> QrPicture(picture.getOrThrow()!!)
        }
        Text(
            "Anyone who has this code can reach the bucket. Don’t share a picture of it.",
            style = Type.small,
            color = colors.mutedForeground
        )
        ActionButton("Done", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}

@Composable
private fun QrPicture(picture: Picture) {
    val bitmap = remember(picture) {
        val width = picture.width.toInt()
        val quiet = 4
        val whole = width + 2 * quiet
        Bitmap.createBitmap(whole, whole, Bitmap.Config.ARGB_8888).apply {
            eraseColor(android.graphics.Color.WHITE)
            for (y in 0 until width) {
                for (x in 0 until width) {
                    if (picture.squares[y * width + x] == 1.toByte()) setPixel(x + quiet, y + quiet, android.graphics.Color.BLACK)
                }
            }
        }.asImageBitmap()
    }
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Image(
            bitmap,
            "The setup code as a QR code",
            Modifier.widthIn(max = 280.dp).fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(16.dp)).background(Color.White)
                .padding(4.dp),
            filterQuality = FilterQuality.None
        )
    }
}

@Composable
private fun BucketKeys(model: SyncViewModel, on: Boolean, onDismiss: () -> Unit) {
    var saved by remember { mutableStateOf(0) }
    var saving by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    // Keys can only be asked for once key sync is on, which may be a moment after the press.
    val found by produceState<Result<List<BucketKey>>?>(null, saved, on) { value = if (on) model.bucketKeys() else null }
    BucketKeysContent(found, saving, problem, onDismiss) { key ->
        saving = key.fingerprint
        problem = null
        scope.launch {
            problem = model.saveKey(key.fingerprint)
            saving = null
            if (problem == null) {
                Toasts.show("Saved ${key.name} to this phone")
                saved++
            }
        }
    }
}

@Composable
fun BucketKeysContent(
    found: Result<List<BucketKey>>?,
    saving: String?,
    problem: String?,
    onDismiss: () -> Unit,
    onSave: (BucketKey) -> Unit
) {
    Sheet(onDismiss, "Keys from your other devices", "Tap one to save it on this phone.") {
        problem?.let { Notice(it) }
        val keys = found?.getOrNull()
        when {
            found == null -> Skeleton(3)

            keys == null -> Notice(found.exceptionOrNull()?.message ?: "Couldn’t reach the bucket.")

            keys.isEmpty() -> Text(
                "Nothing new. To send a key here, pick it in Sync on the other device.",
                style = Type.body,
                color = colors.mutedForeground
            )

            else -> Group {
                keys.forEachIndexed { index, key ->
                    val about = when {
                        key.fingerprint == saving -> "Saving…"
                        key.kind.isEmpty() -> "Damaged, so it can’t be saved"
                        else -> "${kindName(key.kind)} · ${shortPrint(key.fingerprint)}"
                    }
                    ListRow(
                        key.name.ifEmpty { shortPrint(key.fingerprint) },
                        about,
                        Lucide.KeyRound,
                        divider = index > 0,
                        tile = true,
                        onClick = if (key.kind.isEmpty() || saving != null) null else ({ onSave(key) })
                    )
                }
            }
        }
        ActionButton("Done", onDismiss, Modifier.fillMaxWidth(), ButtonKind.Outline)
    }
}
