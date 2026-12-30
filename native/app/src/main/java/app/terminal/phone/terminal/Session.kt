package app.terminal.phone.terminal

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import app.terminal.phone.connection.Connections
import app.terminal.phone.ports.Forwards
import app.terminal.phone.servers.Saved
import app.terminal.phone.settings.Settings
import java.util.UUID
import kotlin.concurrent.thread
import org.connectbot.terminal.CursorShape
import org.connectbot.terminal.CursorStyle
import org.connectbot.terminal.ModifierManager
import org.connectbot.terminal.TerminalEmulator
import org.connectbot.terminal.TerminalEmulatorFactory
import uniffi.terminal_core.Screen
import uniffi.terminal_core.Terminal

/** Ctrl and Alt are tapped, not held, and count for the next key. */
class Latches : ModifierManager {
    var ctrl by mutableStateOf(false)
    var alt by mutableStateOf(false)

    override fun isCtrlActive() = ctrl

    override fun isAltActive() = alt

    override fun isShiftActive() = false

    override fun clearTransients() {
        ctrl = false
        alt = false
    }
}

enum class Status(val label: String) { Connecting("Connecting…"), Connected("Connected"), Over("Ended") }

/** One terminal on a server. It lives on while other screens are shown. */
class Session(
    val server: Saved,
    val title: String,
    private val command: String?,
    settings: Settings,
    private val connections: Connections,
    private val forwards: Forwards,
    onCopy: (String) -> Unit,
    private val onStatus: () -> Unit
) {
    val key: String = UUID.randomUUID().toString()
    val latches = Latches()
    val transcript = Transcript(settings.scrollback)

    var status by mutableStateOf(Status.Connecting)
        private set

    /** What the login said last, while it is going on. */
    var progress by mutableStateOf("")
        private set

    /** Why it is over, in words. */
    var ending by mutableStateOf("")
        private set

    /** Whether the line being written is sudo asking for the password. */
    var sudo by mutableStateOf(false)
        private set

    val emulator: TerminalEmulator = TerminalEmulatorFactory.create(
        defaultForeground = Color.White,
        defaultBackground = Color.Black,
        cursorStyle = settings.cursor(),
        onKeyboardInput = { terminal?.send(it) },
        onResize = { terminal?.resize(it.columns.toUShort(), it.rows.toUShort()) },
        maxScrollbackLines = settings.scrollback,
        autoDetectUrls = true,
        onClipboardCopy = onCopy
    )

    private val main = Handler(Looper.getMainLooper())

    @Volatile private var terminal: Terminal? = null

    @Volatile private var closed = false

    init {
        connect()
    }

    /** Logs in again after it ended. What was on the screen stays above. */
    fun reconnect() {
        if (status != Status.Over) return
        status = Status.Connecting
        progress = ""
        connect()
    }

    /** Types `text` into the terminal. */
    fun send(text: String) {
        sudo = false
        terminal?.send(text.toByteArray())
    }

    /** Opens a port of this session's server on the phone and returns the phone's. Blocks. */
    fun forward(port: Int): Int {
        val forward = connections.get(server).forward(port.toUShort(), 0u)
        forwards.all.add(Forwards.Open(server.id, port.toUShort(), forward.localPort(), forward))
        return forward.localPort().toInt()
    }

    fun close() {
        closed = true
        terminal?.stop()
    }

    private fun connect() {
        thread(name = "login") {
            try {
                val connection = connections.get(server) { said -> main.post { progress = said.trim() } }
                val size = emulator.dimensions
                val opened = connection.shell(command, size.columns.toUShort(), size.rows.toUShort(), Output())
                if (closed) opened.stop() else onConnected(opened)
            } catch (failed: Exception) {
                onOver(failed.message ?: "Couldn’t connect.")
            }
        }
    }

    private fun onConnected(opened: Terminal) {
        terminal = opened
        main.post {
            status = Status.Connected
            onStatus()
            // The size may have changed while logging in.
            val now = emulator.dimensions
            opened.resize(now.columns.toUShort(), now.rows.toUShort())
        }
    }

    private fun onOver(why: String) {
        terminal = null
        main.post {
            status = Status.Over
            ending = why
            sudo = false
            emulator.writeInput("\r\n".toByteArray())
            onStatus()
        }
    }

    /** What the server writes. Called from the core's threads. */
    private inner class Output : Screen {
        override fun output(data: ByteArray) {
            emulator.writeInput(data)
            transcript.add(data)
            val asks = SUDO.containsMatchIn(transcript.last)
            main.post { sudo = asks }
        }

        override fun closed(code: Int?) = onOver(
            when (code) {
                null -> "The connection was lost."
                0 -> "The shell ended."
                else -> "The shell ended with code $code."
            }
        )
    }

    private companion object {
        val SUDO = Regex("""^\[sudo[^]]*] password for [^:]+: ?$|^\(current\) UNIX password: ?$""")
    }
}

private fun Settings.cursor() = CursorStyle(
    shape = when (cursorStyle) {
        "block" -> CursorShape.BLOCK
        "underline" -> CursorShape.UNDERLINE
        else -> CursorShape.BAR_LEFT
    },
    blink = cursorBlink
)
