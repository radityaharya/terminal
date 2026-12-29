package app.terminal.phone.terminal

import app.terminal.phone.Nav
import app.terminal.phone.Question
import app.terminal.phone.settings.Settings
import app.terminal.phone.settings.TerminalFont
import app.terminal.phone.ui.ListRow
import app.terminal.phone.ui.Group
import app.terminal.phone.ui.Sheet
import com.composables.icons.lucide.ArrowLeft
import com.composables.icons.lucide.EllipsisVertical
import com.composables.icons.lucide.Lucide

import android.content.ClipboardManager
import android.content.Context
import android.view.HapticFeedbackConstants
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.graphics.toArgb
import app.terminal.phone.ui.terminalColors
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.connectbot.terminal.Terminal
import org.connectbot.terminal.VTermKey

@Composable
fun TerminalScreen(key: String, nav: Nav) {
    val session = Sessions.find(key) ?: return
    var menu by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val focus = remember { FocusRequester() }
    var find by remember { mutableStateOf(false) }
    // So that a keyboard with keys types into the terminal at once, not onto the buttons above it.
    LaunchedEffect(key) { runCatching { focus.requestFocus() } }
    var link by remember { mutableStateOf<String?>(null) }
    var keyboard by remember { mutableStateOf(false) }
    val look = terminalColors()
    LaunchedEffect(look) { session.emulator.applyColorScheme(look.ansi, look.foreground.toArgb(), look.background.toArgb()) }
    val paste = {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString()?.let(session.emulator::pasteText)
        Unit
    }

    Column(
        Modifier.fillMaxSize().background(look.background).statusBarsPadding()
            // Above the keyboard, or above the gesture bar when it is down.
            .windowInsetsPadding(WindowInsets.ime.union(WindowInsets.navigationBars)),
    ) {
        Row(Modifier.fillMaxWidth().height(48.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = nav::back) { Icon(Lucide.ArrowLeft, "Back", tint = look.foreground) }
            Text(session.title, Modifier.weight(1f), color = look.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium)
            if (session.status == Status.Connecting) Text("Connecting…", color = look.foreground.copy(alpha = 0.6f), style = MaterialTheme.typography.labelMedium)
            IconButton(onClick = { menu = true }) { Icon(Lucide.EllipsisVertical, "Menu", tint = look.foreground) }
        }
        Terminal(
            terminalEmulator = session.emulator,
            modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 4.dp),
            typeface = TerminalFont.typeface,
            initialFontSize = Settings.fontSize.sp,
            backgroundColor = look.background,
            foregroundColor = look.foreground,
            keyboardEnabled = true,
            showSoftKeyboard = keyboard,
            focusRequester = focus,
            onTerminalTap = { keyboard = true },
            // The person may put the keyboard away with Back; the next tap brings it again.
            onImeVisibilityChanged = { keyboard = it },
            modifierManager = session.latches,
            onPasteRequest = paste,
            onHyperlinkClick = { link = it },
        )
        if (session.sudo) SudoBar(session)
        Keys(session, paste)
    }

    if (find) FindSheet(session) { find = false }
    link?.let { LinkSheet(session, it) { link = null } }

    if (menu) {
        Sheet({ menu = false }) {
            val go = { run: () -> Unit ->
                menu = false
                run()
            }
            val others = Sessions.all.filter { it.key != key }
            if (others.isNotEmpty()) Group("Switch to") {
                others.forEachIndexed { index, other ->
                    ListRow(other.title, other.status.label, divider = index > 0, onClick = {
                        go {
                            nav.back()
                            nav.terminal(other.key)
                        }
                    })
                }
            }
            Group("This server") {
                ListRow("New terminal", divider = false, onClick = { go { nav.newTerminal(session.server.id) } })
                ListRow("Find in this terminal", onClick = { go { find = true } })
                ListRow("Files", onClick = { go { nav.feature(session.server.id, "files") } })
                ListRow("Docker", onClick = { go { nav.feature(session.server.id, "docker") } })
                ListRow("Monitor", onClick = { go { nav.feature(session.server.id, "monitor") } })
                ListRow("AI", onClick = { go { nav.feature(session.server.id, "ai") } })
                ListRow("Close this terminal", onClick = {
                    go {
                        nav.back()
                        Sessions.close(key)
                    }
                })
            }
        }
    }
}

@Composable
private fun Keys(session: Session, paste: () -> Unit) {
    val view = LocalView.current
    val latches = session.latches
    fun modifiers() = (if (latches.alt) 2 else 0) or (if (latches.ctrl) 4 else 0)

    @Composable
    fun key(label: String, on: Boolean = false, run: () -> Unit) {
        Box(
            Modifier.height(48.dp).widthIn(min = 48.dp)
                .background(if (on) MaterialTheme.colorScheme.primary else Color.Transparent)
                .clickable {
                    view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                    run()
                }
                .padding(horizontal = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Text(label, color = if (on) MaterialTheme.colorScheme.onPrimary else terminalColors().foreground, fontFamily = FontFamily.Monospace, fontSize = 14.sp, textAlign = TextAlign.Center)
        }
    }

    fun press(code: Int) {
        session.emulator.dispatchKey(modifiers(), code)
        latches.clearTransients()
    }

    fun type(char: Char, with: Int = 0) {
        session.emulator.dispatchCharacter(modifiers() or with, char)
        latches.clearTransients()
    }

    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())) {
        key("esc") { press(VTermKey.ESCAPE) }
        key("tab") { press(VTermKey.TAB) }
        key("ctrl", latches.ctrl) { latches.ctrl = !latches.ctrl }
        key("←") { press(VTermKey.LEFT) }
        key("↓") { press(VTermKey.DOWN) }
        key("↑") { press(VTermKey.UP) }
        key("→") { press(VTermKey.RIGHT) }
        key("^C") { type('c', 4) }
        for (char in "/-|~") key(char.toString()) { type(char) }
        key("alt", latches.alt) { latches.alt = !latches.alt }
        key("^D") { type('d', 4) }
        key("^Z") { type('z', 4) }
        key("^R") { type('r', 4) }
        key("paste") { paste() }
        key("home") { press(VTermKey.HOME) }
        key("end") { press(VTermKey.END) }
        key("pgup") { press(VTermKey.PAGEUP) }
        key("pgdn") { press(VTermKey.PAGEDOWN) }
    }
}

/** What the login asks: whether to trust a new server, a password, a passphrase. */
@Composable
fun Ask(question: Question) {
    var text by remember(question) { mutableStateOf("") }
    val trust = !question.secret && "(yes/no)" in question.text
    AlertDialog(
        onDismissRequest = { question.answer(null) },
        title = { Text(if (trust) "New server" else "Log in") },
        text = {
            Column {
                Text(if (trust) question.text.substringBefore("Connect and remember it") else question.text)
                if (!trust) {
                    OutlinedTextField(
                        text, { text = it }, Modifier.fillMaxWidth().padding(top = 12.dp), singleLine = true,
                        visualTransformation = if (question.secret) PasswordVisualTransformation() else VisualTransformation.None,
                        keyboardOptions = KeyboardOptions(keyboardType = if (question.secret) KeyboardType.Password else KeyboardType.Text, autoCorrectEnabled = false),
                        keyboardActions = KeyboardActions(onDone = { question.answer(text) }),
                    )
                }
            }
        },
        confirmButton = { TextButton(onClick = { question.answer(if (trust) "yes" else text) }) { Text(if (trust) "Trust" else "Continue") } },
        dismissButton = { TextButton(onClick = { question.answer(null) }) { Text("Cancel") } },
    )
}
