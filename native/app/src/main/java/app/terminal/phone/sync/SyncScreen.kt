package app.terminal.phone.sync

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.ui.ActionButton
import app.terminal.phone.ui.ButtonKind
import app.terminal.phone.ui.Card
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.Field
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Loading
import app.terminal.phone.ui.Notice
import app.terminal.phone.ui.Screen
import app.terminal.phone.ui.Sheet
import app.terminal.phone.ui.Type
import app.terminal.phone.ui.colors
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private const val SHORTEST = 12
private val secretly = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password)

/** One call at a time, off the main thread, keeping what went wrong. */
private class Work(private val scope: kotlinx.coroutines.CoroutineScope) {
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)

    fun <T> run(call: () -> T, then: (T) -> Unit = {}) {
        busy = true
        error = null
        scope.launch {
            try {
                then(withContext(Dispatchers.IO) { call() })
            } catch (failed: Exception) {
                error = SyncState.words(failed)
            }
            busy = false
        }
    }
}

/** `"make"`, `"join"` or `"on"`, out of the core's JSON string. */
private fun step(json: String) = json.trim('"')

@Composable
fun SyncScreen(nav: Nav) {
    val graph = LocalGraph.current
    val scope = rememberCoroutineScope()
    val work = remember { Work(scope) }
    // Where the setup is: null before it starts.
    var setup by remember { mutableStateOf<String?>(null) }
    Screen("Sync", onBack = {
        if (setup != null) {
            graph.profiles.syncCancel()
            setup = null
        } else {
            nav.back()
        }
    }) {
        work.error?.let { Notice(it) }
        if (work.busy) Loading("Working…")
        if (graph.sync.on && setup == null) {
            On(work, onJoin = { setup = it })
        } else {
            Setup(work, setup, onStep = { setup = it.takeIf { step -> step != "on" } })
        }
    }
}

@Composable
private fun Setup(work: Work, step: String?, onStep: (String) -> Unit) {
    val graph = LocalGraph.current
    val context = LocalContext.current
    var address by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var code by remember { mutableStateOf("") }
    var passphrase by remember(step) { mutableStateOf("") }
    var again by remember(step) { mutableStateOf("") }
    var made by remember(step) { mutableStateOf<String?>(null) }
    var preview by remember(step) { mutableStateOf<JSONObject?>(null) }
    val connectWith = { text: String -> work.run({ graph.profiles.syncConnectWithCode(text) }) { onStep(step(it)) } }

    val shown = preview
    if (shown != null) {
        Card("What happens when you turn it on") {
            for (line in lines(shown)) Text(line, style = Type.body, color = colors.mutedForeground)
        }
        ActionButton("Turn on sync", {
            work.run({ graph.profiles.syncConfirm() }) { onStep(step(it)) }
        }, Modifier.fillMaxWidth(), enabled = !work.busy)
        return
    }
    when (step) {
        null -> {
            Card("From another device") {
                Text(
                    "On a computer that syncs already, open Settings, Sync, and show its setup code.",
                    style = Type.small,
                    color = colors.mutedForeground
                )
                ActionButton("Scan QR code", {
                    val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
                    GmsBarcodeScanning.getClient(context, options).startScan()
                        .addOnSuccessListener { barcode -> barcode.rawValue?.let(connectWith) }
                        .addOnFailureListener { work.error = "The scanner couldn’t start. Paste the code instead." }
                }, Modifier.fillMaxWidth(), enabled = !work.busy)
                Field(code, { code = it }, "Or paste the setup code", options = secretly, secret = true)
                ActionButton(
                    "Connect with code",
                    { connectWith(code) },
                    kind = ButtonKind.Secondary,
                    enabled =
                        !work.busy && code.isNotBlank()
                )
            }
            Card("With your bucket") {
                Field(address, {
                    address = it
                }, "Bucket address", options = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri))
                Field(token, { token = it }, "API token", options = secretly, secret = true)
                Text(
                    "Needs Object Read & Write for this bucket only. It is sealed with this phone’s keystore.",
                    style = Type.small,
                    color = colors.mutedForeground
                )
                ActionButton(
                    "Connect",
                    { work.run({ graph.profiles.syncConnect(address, token) }) { onStep(step(it)) } },
                    enabled =
                        !work.busy && address.isNotBlank() && token.isNotBlank()
                )
            }
        }

        "join" -> Card("Passphrase") {
            Text(
                "This bucket has synced data already. Enter the passphrase you chose on the first device.",
                style = Type.small,
                color = colors.mutedForeground
            )
            Field(passphrase, { passphrase = it }, "Passphrase", options = secretly, secret = true)
            ActionButton(
                "Continue",
                { work.run({ graph.profiles.syncUnlock(passphrase) }) { preview = JSONObject(it) } },
                enabled =
                    !work.busy && passphrase.isNotEmpty()
            )
        }

        "make" -> Card("New passphrase") {
            Text(
                "At least $SHORTEST characters. Nobody can recover it, and your other devices need it to join.",
                style = Type.small,
                color = colors.mutedForeground
            )
            made?.let { Text(it, style = Type.headline, color = colors.foreground) }
            ActionButton("Make one for me", {
                val new = graph.profiles.syncMadePassphrase()
                made = new
                passphrase = new
                again = ""
            }, kind = ButtonKind.Secondary)
            if (made == null) Field(passphrase, { passphrase = it }, "New passphrase", options = secretly, secret = true)
            Field(again, { again = it }, "The same passphrase again", options = secretly, secret = true)
            ActionButton(
                "Continue",
                { work.run({ graph.profiles.syncUnlock(passphrase) }) { preview = JSONObject(it) } },
                enabled =
                    !work.busy && passphrase.length >= SHORTEST && passphrase == again
            )
        }
    }
}

private fun lines(preview: JSONObject): List<String> {
    val arriving = preview.optInt("arriving")
    val leaving = preview.optInt("leaving")
    val replaced = preview.optInt("replaced")
    val same = preview.optInt("same")
    val settings = preview.optInt("settings")
    fun profiles(count: Int) = if (count == 1) "1 profile" else "$count profiles"
    return listOfNotNull(
        "${profiles(arriving)} will be added to this phone.".takeIf { arriving > 0 },
        "${profiles(leaving)} from this phone will be added to the bucket.".takeIf { leaving > 0 },
        "${profiles(replaced)} on this phone will be replaced by the bucket’s version.".takeIf { replaced > 0 },
        "${profiles(same)} ${if (same == 1) "is" else "are"} the same on both.".takeIf { same > 0 },
        "$settings settings, themes or shortcuts will change to the bucket’s version.".takeIf { settings > 0 },
        "There are no profiles yet, here or in the bucket.".takeIf { arriving + leaving + replaced + same == 0 }
    )
}

@Composable
private fun On(work: Work, onJoin: (String) -> Unit) {
    val graph = LocalGraph.current
    val status = graph.sync.status
    var sheet by remember { mutableStateOf<String?>(null) }
    var confirm by remember { mutableStateOf(false) }
    var text by remember(sheet) { mutableStateOf("") }
    var bucketKeys by remember { mutableStateOf<JSONArray?>(null) }
    val trouble = graph.sync.trouble

    Card(status.optString("address").removePrefix("https://")) {
        Text(graph.sync.summary, style = Type.small, color = if (trouble == null) colors.mutedForeground else colors.destructive)
        ActionButton("Sync now", { graph.profiles.syncNow() }, kind = ButtonKind.Secondary)
        when (trouble?.optString("code")) {
            "vault_changed", "vault_gone" -> ActionButton("Join again", {
                work.run({ graph.profiles.syncConnectAgain() }) { onJoin(step(it)) }
            })
        }
    }
    Group("Keys") {
        ListRow("Sync SSH keys", "Off unless you turn it on", divider = false, trailing = {
            Switch(status.optBoolean("keys"), { on -> work.run({ graph.profiles.syncChooseKeys(on) }) })
        })
        if (status.optBoolean("keys")) {
            val local = JSONArray(graph.profiles.syncLocalKeys())
            val picked = status.optJSONArray("picked")?.let { array -> (0 until array.length()).map { array.getString(it) } }.orEmpty()
            for (index in 0 until local.length()) {
                val key = local.getJSONObject(index)
                val print = key.getString("fingerprint")
                ListRow(key.getString("path"), "${key.getString("kind")} $print", trailing = {
                    Switch(print in picked, { on -> work.run({ graph.profiles.syncChooseKey(print, on) }) })
                })
            }
            ListRow("Keys in the bucket", "Save one to this phone", onClick = {
                work.run({ graph.profiles.syncBucketKeys() }) {
                    bucketKeys =
                        JSONArray(it)
                }
            })
        }
    }
    Group("This bucket") {
        ListRow("Show the setup code", "Brings another device here. It still needs the passphrase.", divider = false, onClick = {
            sheet =
                "code"
        })
        ListRow("Replace the API token", onClick = { sheet = "token" })
        ListRow("Change the passphrase", onClick = { sheet = "passphrase" })
        ListRow("Start over", "Replaces the synced data with what is on this phone", onClick = { sheet = "over" })
        ListRow("Turn off on this phone", "Nothing is deleted, here or there", onClick = { confirm = true })
    }
    if (confirm) {
        Confirm("Turn sync off?", "This phone forgets the bucket. Nothing is deleted.", "Turn off", { confirm = false }) {
            work.run({ graph.profiles.syncTurnOff() })
        }
    }
    bucketKeys?.let { keys ->
        Sheet({ bucketKeys = null }) {
            if (keys.length() == 0) {
                Text("There are none.", style = Type.body, color = colors.mutedForeground)
            } else {
                Group {
                    for (index in 0 until keys.length()) {
                        val key = keys.getJSONObject(index)
                        ListRow(key.getString("name"), key.getString("fingerprint"), divider = index > 0, onClick = {
                            bucketKeys = null
                            work.run({ graph.profiles.syncSaveKey(key.getString("fingerprint")) })
                        })
                    }
                }
            }
        }
    }
    sheet?.let { which ->
        Sheet({ sheet = null }) {
            if (which == "code") {
                SetupCode()
            } else {
                val label = if (which == "token") "New API token" else "New passphrase"
                if (which == "over") Text("Every other device has to join again.", style = Type.body, color = colors.mutedForeground)
                Field(text, { text = it }, label, options = secretly, secret = true)
                ActionButton(
                    if (which == "over") "Start over" else "Save",
                    {
                        val value = text
                        sheet = null
                        work.run({
                            when (which) {
                                "token" -> graph.profiles.syncReplaceToken(value)
                                "passphrase" -> graph.profiles.syncChangePassphrase(value)
                                else -> graph.profiles.syncStartOver(value)
                            }
                        })
                    },
                    kind = if (which ==
                        "over"
                    ) {
                        ButtonKind.Destructive
                    } else {
                        ButtonKind.Primary
                    },
                    enabled = if (which ==
                        "token"
                    ) {
                        text.isNotBlank()
                    } else {
                        text.length >= SHORTEST
                    }
                )
            }
        }
    }
}

/** The code as a QR picture. It holds the bucket's secret, so it is shown only when asked for. */
@Composable
private fun SetupCode() {
    val graph = LocalGraph.current
    val picture = remember { runCatching { graph.profiles.syncSetupPicture() }.getOrNull() }
    if (picture == null) {
        Notice("Couldn’t make the setup code.")
        return
    }
    val width = picture.width.toInt()
    val bitmap = remember {
        val quiet = 4
        val whole = width + 2 * quiet
        Bitmap.createBitmap(whole, whole, Bitmap.Config.ARGB_8888).apply {
            eraseColor(android.graphics.Color.WHITE)
            for (y in 0 until width) {
                for (x in 0 until width) {
                    if (picture.squares[y * width + x] ==
                        1.toByte()
                    ) {
                        setPixel(x + quiet, y + quiet, android.graphics.Color.BLACK)
                    }
                }
            }
        }.asImageBitmap()
    }
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Image(
            bitmap,
            "The setup code as a QR code",
            Modifier.background(Color.White).padding(4.dp).size(260.dp),
            filterQuality = FilterQuality.None
        )
    }
}
