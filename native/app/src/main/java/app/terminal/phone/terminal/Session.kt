package app.terminal.phone.terminal

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import app.terminal.phone.connection.Connections
import app.terminal.phone.servers.Mark
import app.terminal.phone.servers.Saved
import app.terminal.phone.settings.Settings
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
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

/** Why a terminal is over when nobody asked for it, and when its shell was left. */
const val LOST = "The connection was lost."
const val LEFT = "The shell ended."

enum class Status(val label: String) { Connecting("Connecting…"), Connected("Connected"), Over("Ended") }

/** One terminal on a server. It lives on while other screens are shown. */
class Session(
    val server: Saved,
    val title: String,
    private val command: String?,
    settings: Settings,
    private val connections: Connections,
    onCopy: (String) -> Unit,
    private val onStatus: () -> Unit
) {
    val key: String = UUID.randomUUID().toString()
    val mark = Mark.of(server.title, server.color)
    val latches = Latches()
    val transcript = Transcript(settings.scrollback)

    var status by mutableStateOf(Status.Connecting)
        private set

    /** What the login has said, while it is going on. */
    val said = mutableStateListOf<String>()

    /** Why it is over, in words. */
    var ending by mutableStateOf("")
        private set

    /** Whether the line being written is sudo asking for the password. */
    var sudo by mutableStateOf(false)
        private set

    /** Open until the terminal was laid out, as a shell that starts wider has its first lines cut. */
    private val measured = CountDownLatch(1)

    val emulator: TerminalEmulator = TerminalEmulatorFactory.create(
        defaultForeground = Color.White,
        defaultBackground = Color.Black,
        cursorStyle = settings.cursor(),
        onKeyboardInput = { terminal?.send(it) },
        onResize = {
            measured.countDown()
            terminal?.resize(it.columns.toUShort(), it.rows.toUShort())
        },
        maxScrollbackLines = settings.scrollback,
        autoDetectUrls = true,
        onClipboardCopy = onCopy
    )

    private val main = Handler(Looper.getMainLooper())

    @Volatile private var terminal: Terminal? = null
    private var login: Connections.Login? = null
    private var closed = false

    init {
        connect()
    }

    /** Logs in again after it ended. What was on the screen stays above. */
    fun reconnect() {
        if (status != Status.Over) return
        status = Status.Connecting
        said.clear()
        connect()
    }

    /** Types `text` into the terminal. */
    fun send(text: String) {
        sudo = false
        terminal?.send(text.toByteArray())
    }

    @Synchronized
    fun close() {
        closed = true
        login?.cancel()
        terminal?.stop()
    }

    private fun connect() {
        val attempt = Connections.Login { said -> main.post { note(said) } }
        login = attempt
        thread(name = "login") {
            try {
                val connection = connections.get(server, attempt)
                measured.await(MEASURE_SECONDS, TimeUnit.SECONDS)
                val size = emulator.dimensions
                val opened = connection.shell(command, size.columns.toUShort(), size.rows.toUShort(), Output())
                onConnected(opened)
            } catch (failed: Exception) {
                onOver(failed.message ?: "Couldn’t connect.")
            }
        }
    }

    @Synchronized
    private fun onConnected(opened: Terminal) {
        if (closed) return opened.stop()
        terminal = opened
        main.post {
            status = Status.Connected
            onStatus()
            // The size may have changed while logging in.
            val now = emulator.dimensions
            opened.resize(now.columns.toUShort(), now.rows.toUShort())
        }
    }

    /** A login may say the same twice, such as when it asks again. */
    private fun note(step: String) {
        val text = step.trim()
        if (text.isNotEmpty() && text != said.lastOrNull()) said.add(text)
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
                null -> LOST
                0 -> LEFT
                else -> "The shell ended with code $code."
            }
        )
    }

    private companion object {
        const val MEASURE_SECONDS = 10L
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
