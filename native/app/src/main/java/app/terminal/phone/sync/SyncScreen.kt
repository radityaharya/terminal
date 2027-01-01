package app.terminal.phone.sync

import android.content.ClipboardManager
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.graphViewModel
import app.terminal.phone.ui.Toasts
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning

private fun scan(context: Context, onCode: (String) -> Unit, onFail: () -> Unit) {
    val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
    GmsBarcodeScanning.getClient(context, options).startScan()
        .addOnSuccessListener { barcode -> barcode.rawValue?.let(onCode) }
        .addOnFailureListener { onFail() }
}

private fun clipboard(context: Context) =
    context.getSystemService(ClipboardManager::class.java).primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()?.trim()

@Composable
fun SyncScreen(nav: Nav) {
    val model = graphViewModel { SyncViewModel(it) }
    val state by model.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val graph = LocalGraph.current
    var sheet by rememberSaveable { mutableStateOf<SyncSheet?>(null) }
    LaunchedEffect(Unit) { model.refresh() }
    val setup = state as? SyncUiState.Setup
    val deeper = setup != null && setup.step != SetupStep.Connect
    BackHandler(deeper, model::back)
    val back = { if (deeper) model.back() else nav.back() }
    when (val shown = state) {
        SyncUiState.Loading -> LoadingContent(back)

        is SyncUiState.Setup -> SetupContent(
            shown,
            SetupActions(
                back = back,
                scan = {
                    scan(context, model::connectWithCode) { model.problem("The scanner couldn’t start. Paste the code instead.") }
                },
                paste = {
                    val code = clipboard(context)
                    if (code.isNullOrEmpty()) {
                        model.problem("There’s nothing to paste. Copy the setup code first.")
                    } else {
                        model.connectWithCode(code)
                    }
                },
                connect = model::connect,
                unlock = model::unlock,
                retyped = model::retyped,
                makePassphrase = model::madePassphrase,
                confirm = model::confirm
            )
        )

        is SyncUiState.On -> OnContent(
            shown,
            OnActions(
                back = back,
                syncNow = model::syncNow,
                joinAgain = model::joinAgain,
                chooseKeys = model::chooseKeys,
                chooseKey = model::chooseKey,
                addKeys = nav::keys,
                copy = {
                    graph.copy(it)
                    Toasts.show("Address copied")
                },
                open = { sheet = it }
            )
        )
    }
    val on = state as? SyncUiState.On
    if (on != null) sheet?.let { SyncSheetHost(it, on.on, model) { sheet = null } }
}
