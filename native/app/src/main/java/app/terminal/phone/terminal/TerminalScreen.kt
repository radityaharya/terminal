package app.terminal.phone.terminal

import android.content.ClipboardManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key as keyOf
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.terminal.phone.LocalGraph
import app.terminal.phone.Nav
import app.terminal.phone.connection.Connections
import app.terminal.phone.graphViewModel
import app.terminal.phone.keys.InstallKeySheet
import app.terminal.phone.keys.PickKey
import app.terminal.phone.servers.fill
import app.terminal.phone.ui.Confirm
import app.terminal.phone.ui.colors
import app.terminal.phone.ui.morph
import app.terminal.phone.ui.terminalColors
import org.connectbot.terminal.Terminal
import uniffi.terminal_core.PhoneKey

/** What is under the keys: nothing, Android's keyboard or our panel. */
private enum class Input { None, Keyboard, Panel }

private sealed interface Over {
    data object Menu : Over

    data object New : Over

    data object Find : Over

    data object SignIn : Over

    data class Install(val key: PhoneKey) : Over

    data object Close : Over

    data class Link(val address: String) : Over
}

@Composable
fun TerminalScreen(first: String, nav: Nav) {
    val model = graphViewModel(first) { TerminalViewModel(it, first) }
    val session = model.session
    if (session == null) {
        LaunchedEffect(Unit) { nav.back() }
        return
    }
    var over by remember { mutableStateOf<Over?>(null) }
    Column(
        Modifier.fillMaxSize().background(colors.background).statusBarsPadding()
            // Before Android 13 Back is a key like any other, and the terminal would keep it.
            .onPreviewKeyEvent { event ->
                val back = event.keyOf == Key.Back
                if (back && event.type == KeyEventType.KeyUp) nav.back()
                back
            }
    ) {
        TerminalTabs(model.tabs, session.key, nav::back, model::show, onNew = { over = Over.New }, onMenu = { over = Over.Menu })
        key(session.key) {
            TerminalPane(session, onLink = { over = Over.Link(it) }, offeredKey = { model.offeredKey(session.server) }, onKey = {
                over =
                    if (it == null) Over.SignIn else Over.Install(it)
            }, onClose = model::close)
        }
    }
    val dismiss = { over = null }
    val paste = rememberPaste(session)
    when (val shown = over) {
        null -> Unit

        Over.Find -> FindSheet(session, dismiss)

        is Over.Link -> LinkSheet(
            shown.address,
            session.server.title,
            onForward = { port -> model.forward(session, port) },
            onCopy = {
                dismiss()
                model.copy(shown.address)
            },
            dismiss
        )

        Over.New -> NewTerminalSheet(session.server, model.servers, dismiss) {
            dismiss()
            model.open(it)
        }

        Over.SignIn -> PickKey(model.signInKey(session.server), dismiss) {
            dismiss()
            model.signInWith(session, it)
        }

        is Over.Install -> InstallKeySheet(shown.key, dismiss)

        Over.Close -> Confirm("Close ${session.title}?", "What is running in it stops.", "Close terminal", dismiss) { model.close() }

        Over.Menu -> TerminalMenu(
            session.mark,
            session.title,
            "${session.server.address} · ${session.status.label}",
            dismiss,
            onFind = { over = Over.Find },
            onTool = {
                dismiss()
                nav.tool(session.server.id, it)
            },
            onPaste = {
                dismiss()
                paste()
            },
            // A terminal that has ended holds nothing that closing would stop.
            onClose = {
                dismiss()
                if (session.status == Status.Over) model.close() else over = Over.Close
            }
        )
    }
}

/** One terminal with its keys. */
@Composable
private fun TerminalPane(
    session: Session,
    onLink: (String) -> Unit,
    /** The key that a login to this server offers, or null when there is none. */
    offeredKey: suspend () -> PhoneKey?,
    /** Asked to put a key on the server, or with null to choose one. */
    onKey: (PhoneKey?) -> Unit,
    onClose: () -> Unit
) {
    var input by rememberSaveable { mutableStateOf(Input.None) }
    val focus = remember { FocusRequester() }
    val paste = rememberPaste(session)
    val connected = session.status == Status.Connected
    LaunchedEffect(connected) {
        input = if (connected) Input.Keyboard else Input.None
        // So that a keyboard with keys types into the terminal at once, not onto the buttons above it.
        if (connected) focus.requestFocus()
    }
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).morph(session.key)) {
            TerminalView(
                session,
                focus,
                keyboard = input == Input.Keyboard,
                onTap = { if (connected) input = Input.Keyboard },
                // The person may put the keyboard away with Back; the next tap brings it again.
                onKeyboard = { shown -> if (!shown && input == Input.Keyboard) input = Input.None },
                paste,
                onLink
            )
            when (session.status) {
                Status.Connecting -> ConnectingPane(session.mark, session.server.address, session.said, onClose)
                Status.Over -> Ended(session, offeredKey, onKey, onClose, Modifier.align(Alignment.BottomCenter))
                Status.Connected -> Unit
            }
        }
        if (connected) {
            if (session.sudo) SudoBar(session)
            KeyBar(
                isLatched = {
                    when (it) {
                        KeyAction.LatchCtrl -> session.latches.ctrl
                        KeyAction.LatchAlt -> session.latches.alt
                        else -> false
                    }
                },
                panelOpen = input == Input.Panel,
                onPanel = { input = if (input == Input.Panel) Input.Keyboard else Input.Panel },
                onKey = { session.perform(it, paste) }
            )
            UnderKeys(input == Input.Panel) { KeyPanel({ session.perform(it, paste) }) }
        }
        // The keys and what is behind Android's own bar are one piece.
        Spacer(
            Modifier.fillMaxWidth().background(colors.panel)
                .windowInsetsBottomHeight(WindowInsets.navigationBars)
        )
    }
}

/** The card for a terminal that is over. It comes once it is known which key was offered, so it doesn't change under a thumb. */
@Composable
private fun Ended(
    session: Session,
    offeredKey: suspend () -> PhoneKey?,
    onKey: (PhoneKey?) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier
) {
    var key by remember(session.ending) { mutableStateOf<PhoneKey?>(null) }
    val remedy by produceState<Remedy?>(null, session.ending) {
        value = if (Connections.isRefusal(session.ending)) {
            key = offeredKey()
            if (key == null) Remedy.AddKey else Remedy.InstallKey
        } else {
            Remedy.Reconnect
        }
    }
    remedy?.let { Ending(session.ending, it, EndedActions(session::reconnect, { onKey(null) }, { onKey(key) }, onClose), modifier) }
}

@Composable
private fun TerminalView(
    session: Session,
    focus: FocusRequester,
    keyboard: Boolean,
    onTap: () -> Unit,
    onKeyboard: (Boolean) -> Unit,
    onPaste: () -> Unit,
    onLink: (String) -> Unit
) {
    val graph = LocalGraph.current
    val look = terminalColors()
    val cursor = session.mark.fill()
    LaunchedEffect(look, cursor) {
        session.emulator.applyColorScheme(look.ansi, look.foreground.toArgb(), look.background.toArgb())
        // The sequence a program would set the cursor's colour with: here it says which host this is.
        session.emulator.writeInput("\u001b]12;#%06x\u0007".format(cursor.toArgb() and 0xFFFFFF).toByteArray())
    }
    Terminal(
        terminalEmulator = session.emulator,
        modifier = Modifier.fillMaxSize().background(look.background).padding(horizontal = 16.dp),
        typeface = graph.terminalFont.typeface,
        initialFontSize = graph.settings.fontSize.sp,
        backgroundColor = look.background,
        foregroundColor = look.foreground,
        keyboardEnabled = true,
        showSoftKeyboard = keyboard,
        focusRequester = focus,
        onTerminalTap = onTap,
        onImeVisibilityChanged = onKeyboard,
        modifierManager = session.latches,
        onPasteRequest = onPaste,
        onHyperlinkClick = onLink
    )
}

/**
 * The room under the keys: as high as Android's keyboard is, and kept that high for `panel`, so
 * that going from one to the other moves nothing above them.
 */
@Composable
private fun UnderKeys(open: Boolean, panel: @Composable () -> Unit) {
    val density = LocalDensity.current
    val height = (WindowInsets.ime.getBottom(density) - WindowInsets.navigationBars.getBottom(density)).coerceAtLeast(0)
    var tallest by rememberSaveable { mutableIntStateOf(0) }
    if (height > tallest) tallest = height
    val room: Dp = with(density) { if (open) maxOf(tallest.toDp(), PANEL) else height.toDp() }
    Box(Modifier.fillMaxWidth().height(room)) { if (open) panel() }
}

private val PANEL = 280.dp

@Composable
private fun rememberPaste(session: Session): () -> Unit {
    val context = LocalContext.current
    return remember(session) {
        {
            val clip = context.getSystemService(ClipboardManager::class.java).primaryClip
            clip?.getItemAt(0)?.coerceToText(context)?.let { session.emulator.pasteText(it.toString()) }
        }
    }
}
