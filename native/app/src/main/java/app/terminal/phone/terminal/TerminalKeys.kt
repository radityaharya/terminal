package app.terminal.phone.terminal

import org.connectbot.terminal.VTermKey

/** What a key above the keyboard does. */
sealed interface KeyAction {
    /** A key that types no character, one of [VTermKey]. */
    data class Press(val code: Int) : KeyAction

    data class Type(val char: Char) : KeyAction

    /** `char` with Ctrl held. */
    data class Control(val char: Char) : KeyAction

    data object LatchCtrl : KeyAction

    data object LatchAlt : KeyAction

    data object Paste : KeyAction
}

/** `name` is what a screen reader says, `hint` what the key is for. A key that `repeats` does so while held. */
data class TerminalKey(
    val label: String,
    val action: KeyAction,
    val name: String = label,
    val hint: String? = null,
    val repeats: Boolean = false
)

class KeySection(val title: String, val keys: List<TerminalKey>)

object TerminalKeys {
    private fun press(label: String, code: Int, name: String = label, repeats: Boolean = false) =
        TerminalKey(label, KeyAction.Press(code), name, repeats = repeats)

    private fun control(char: Char, hint: String) =
        TerminalKey("^${char.uppercase()}", KeyAction.Control(char), "Ctrl ${char.uppercase()}, $hint", hint)

    private fun symbols(chars: String) = chars.map { TerminalKey(it.toString(), KeyAction.Type(it)) }

    private val stop = control('c', "stop")

    /** Above the keyboard, the most used first. */
    val bar = listOf(
        press("esc", VTermKey.ESCAPE, "Escape"),
        press("tab", VTermKey.TAB, "Tab"),
        TerminalKey("ctrl", KeyAction.LatchCtrl, "Control"),
        TerminalKey("alt", KeyAction.LatchAlt, "Alt"),
        stop.copy(hint = null),
        TerminalKey("paste", KeyAction.Paste, "Paste")
    ) + symbols("/-|~")

    val left = press("←", VTermKey.LEFT, "Left", repeats = true)
    val down = press("↓", VTermKey.DOWN, "Down", repeats = true)
    val up = press("↑", VTermKey.UP, "Up", repeats = true)
    val right = press("→", VTermKey.RIGHT, "Right", repeats = true)

    /** The panel that takes the keyboard's place. */
    val panel = listOf(
        KeySection(
            "Shortcuts",
            listOf(
                stop,
                control('d', "exit"),
                control('z', "pause"),
                control('r', "history"),
                control('l', "clear"),
                control('u', "cut line"),
                control('a', "to start"),
                control('e', "to end"),
                control('w', "cut word"),
                control('k', "cut right")
            )
        ),
        KeySection(
            "Move",
            listOf(
                press("home", VTermKey.HOME, "Home"),
                press("end", VTermKey.END, "End"),
                press("pgup", VTermKey.PAGEUP, "Page up", repeats = true),
                press("pgdn", VTermKey.PAGEDOWN, "Page down", repeats = true),
                press("del", VTermKey.DEL, "Delete", repeats = true)
            )
        ),
        KeySection("Symbols", symbols("~/|-_\\`'\"$&*;:=+<>{}[]()#")),
        KeySection("Function keys", (1..12).map { press("F$it", VTermKey.FUNCTION_0 + it) })
    )
}

private const val ALT = 2
private const val CTRL = 4

/** Does what `action` says, together with a latched Ctrl or Alt. */
fun Session.perform(action: KeyAction, onPaste: () -> Unit) {
    val held = (if (latches.alt) ALT else 0) or (if (latches.ctrl) CTRL else 0)
    when (action) {
        KeyAction.LatchCtrl -> latches.ctrl = !latches.ctrl
        KeyAction.LatchAlt -> latches.alt = !latches.alt
        KeyAction.Paste -> onPaste()
        is KeyAction.Press -> emulator.dispatchKey(held, action.code)
        is KeyAction.Type -> emulator.dispatchCharacter(held, action.char.code)
        is KeyAction.Control -> emulator.dispatchCharacter(held or CTRL, action.char.code)
    }
    if (action != KeyAction.LatchCtrl && action != KeyAction.LatchAlt) latches.clearTransients()
}
