package app.terminal.phone

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import app.terminal.phone.connection.Connections
import app.terminal.phone.connection.KeepAlive
import app.terminal.phone.connection.LoginPrompts
import app.terminal.phone.ports.Forwards
import app.terminal.phone.servers.Servers
import app.terminal.phone.settings.Keystore
import app.terminal.phone.settings.Settings
import app.terminal.phone.settings.TerminalFont
import app.terminal.phone.sync.SyncState
import app.terminal.phone.terminal.Sessions
import uniffi.terminal_core.Changes
import uniffi.terminal_core.Core
import uniffi.terminal_core.Profiles

/** Everything that lives as long as the app does, made once and handed to who needs it. */
class AppGraph(context: Context) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val home = app.filesDir

    val secrets = Keystore(app)
    val terminalFont = TerminalFont(app)
    val sync = SyncState()

    /** The core's saved settings, servers, keys and sync. Most calls read or write files: not on the main thread. */
    val profiles = Profiles(
        home.path,
        secrets,
        object : Changes {
            override fun settings(json: String) {
                main.post { settings.show(json) }
            }

            override fun syncStatus(json: String) {
                main.post { sync.show(json) }
            }
        }
    )
    val settings: Settings = Settings(profiles)
    val servers = Servers(home, settings, profiles)
    val prompts = LoginPrompts(secrets)
    val connections = Connections(app, Core(home.path), profiles, prompts)
    val forwards: Forwards = Forwards { keepAlive() }
    val sessions: Sessions = Sessions(settings, connections, ::copy) { keepAlive() }

    init {
        sync.show(profiles.syncStatus())
    }

    /** Android may stop the app once it is out of sight, unless a notification says what is open. */
    private fun keepAlive() {
        main.post { KeepAlive.update(app, sessions.connected, forwards.all.size) }
    }

    fun copy(text: String) {
        main.post { app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Terminal", text)) }
    }
}

val LocalGraph = staticCompositionLocalOf<AppGraph> { error("No AppGraph provided") }

/** The view model of this screen, made from the app's graph. `key` tells apart those for different things. */
@Composable
inline fun <reified VM : ViewModel> graphViewModel(key: String? = null, crossinline create: (AppGraph) -> VM): VM {
    val graph = LocalGraph.current
    return viewModel(key = key) { create(graph) }
}
