package app.terminal.phone.terminal

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import app.terminal.phone.Net
import app.terminal.phone.ports.Forwards
import app.terminal.phone.servers.Saved
import app.terminal.phone.settings.Settings
import org.connectbot.terminal.CursorShape
import org.connectbot.terminal.CursorStyle
import org.connectbot.terminal.ModifierManager
import org.connectbot.terminal.TerminalEmulator
import org.connectbot.terminal.TerminalEmulatorFactory
import uniffi.terminal_core.Screen
import uniffi.terminal_core.Terminal
import java.util.UUID
import kotlin.concurrent.thread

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

private val SUDO = Regex("""^\[sudo[^\]]*] password for [^:]+: ?$|^\(current\) UNIX password: ?$""")

enum class Status(val label: String) { Connecting("Connecting…"), Connected("Connected"), Over("Ended") }

/** One terminal on a server. It lives on while other screens are shown. */
class Session(val server: Saved, command: String?, val title: String) {
    val key: String = UUID.randomUUID().toString()
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var terminal: Terminal? = null
    @Volatile private var dropped = false
    var status by mutableStateOf(Status.Connecting)
        private set
    val latches = Latches()
    val transcript = Transcript(Settings.scrollback)
    /** Whether the line being written is sudo asking for the password. */
    var sudo by mutableStateOf(false)
        private set

    val emulator: TerminalEmulator = TerminalEmulatorFactory.create(
        defaultForeground = Color(0xFFF3F1EA),
        defaultBackground = Color(0xFF12110E),
        cursorStyle = CursorStyle(
            shape = when (Settings.cursorStyle) {
                "block" -> CursorShape.BLOCK
                "underline" -> CursorShape.UNDERLINE
                else -> CursorShape.BAR_LEFT
            },
            blink = Settings.cursorBlink,
        ),
        onKeyboardInput = { terminal?.send(it) },
        onResize = { terminal?.resize(it.columns.toUShort(), it.rows.toUShort()) },
        maxScrollbackLines = Settings.scrollback,
        autoDetectUrls = true,
        onClipboardCopy = { text -> Net.copy(text) },
    )

    init {
        val screen = object : Screen {
            override fun output(data: ByteArray) {
                emulator.writeInput(data)
                transcript.add(data)
                val asks = SUDO.containsMatchIn(transcript.last)
                main.post { sudo = asks }
            }

            override fun closed(code: Int?) = over(if (code == null) "The connection was lost." else "Ended with code $code.")
        }
        thread {
            try {
                val connection = Net.connection(server) { emulator.writeInput(it.toByteArray()) }
                val size = emulator.dimensions
                val opened = connection.shell(command, size.columns.toUShort(), size.rows.toUShort(), screen)
                if (dropped) opened.stop() else {
                    terminal = opened
                    main.post {
                        status = Status.Connected
                        // Only a login that worked is worth holding the app up for.
                        Net.keepAlive()
                        // The size may have changed while logging in.
                        val now = emulator.dimensions
                        opened.resize(now.columns.toUShort(), now.rows.toUShort())
                    }
                }
            } catch (failed: Exception) {
                over(failed.message ?: "Couldn’t connect.")
            }
        }
    }

    private fun over(said: String) {
        main.post {
            status = Status.Over
            sudo = false
            Net.keepAlive()
            emulator.writeInput("\r\n\u001b[2m$said\u001b[0m\r\n".toByteArray())
        }
    }

    /** Types `text` into the terminal. */
    fun send(text: String) {
        sudo = false
        terminal?.send(text.toByteArray())
    }

    /** The port of this session's server, opened on the phone. */
    fun forward(port: Int): Int = Net.connection(server).forward(port.toUShort(), 0u).let { forward ->
        Forwards.all.add(Forwards.Open(server.id, port.toUShort(), forward.localPort(), forward))
        forward.localPort().toInt()
    }

    fun close() {
        dropped = true
        terminal?.stop()
    }
}

/** Kept for as long as the app's process, so turning the phone or going back loses nothing. */
object Sessions {
    val all = mutableStateListOf<Session>()

    fun find(key: String) = all.firstOrNull { it.key == key }

    fun of(serverId: String) = all.filter { it.server.id == serverId }

    fun open(server: Saved, command: String? = null, title: String? = null): String {
        val same = of(server.id).size
        val session = Session(server, command, title ?: if (same == 0) server.title else "${server.title} ${same + 1}")
        all.add(session)
        return session.key
    }

    fun close(key: String) {
        find(key)?.let {
            it.close()
            all.remove(it)
            Net.keepAlive()
        }
    }
}
