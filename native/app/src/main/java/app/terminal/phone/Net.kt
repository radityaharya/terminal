package app.terminal.phone

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.terminal.phone.servers.Saved
import app.terminal.phone.servers.Servers
import app.terminal.phone.settings.Settings
import app.terminal.phone.sync.SyncState
import android.content.Context
import uniffi.terminal_core.Changes
import uniffi.terminal_core.Profiles
import uniffi.terminal_core.Connection
import uniffi.terminal_core.Core
import uniffi.terminal_core.Login
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap

class Question(val text: String, val secret: Boolean, private val answer: CompletableFuture<String?>) {
    fun answer(text: String?) {
        answer.complete(text)
    }
}

/** The app's one core, its saved servers and a logged-in connection for each that is in use. */
object Net {
    private val main = Handler(Looper.getMainLooper())
    private val connections = ConcurrentHashMap<String, Connection>()
    private val locks = ConcurrentHashMap<String, Any>()

    /** What a login is asking right now; the app shows it over whatever screen is up. */
    var question by mutableStateOf<Question?>(null)
        private set

    lateinit var servers: Servers
        private set
    private lateinit var core: Core
    lateinit var library: Profiles
        private set

    fun start(context: Context) {
        if (::core.isInitialized) return
        val home = context.filesDir
        servers = Servers(home)
        core = Core(home.path)
        val changes = object : Changes {
            override fun settings(json: String) {
                main.post { Settings.show(json) }
            }

            override fun syncStatus(json: String) {
                main.post { SyncState.show(json) }
            }
        }
        library = Profiles(home.path, Keystore(context), changes)
        Settings.load(library, servers)
        SyncState.show(library.syncStatus())
    }

    /**
     * The connection to a server, logging in if there is none. Blocks: call it off the main thread.
     * Throws `CoreException` with a sentence for the person.
     */
    fun connection(server: Saved, say: (String) -> Unit = {}): Connection = synchronized(locks.getOrPut(server.id) { Any() }) {
        connections[server.id]?.takeIf { !it.closed() }?.let { return it }
        val login = object : Login {
            override fun say(text: String) = say(text)

            override fun ask(question: String, echo: Boolean): String? {
                val answer = CompletableFuture<String?>()
                main.post { Net.question = Question(question.replace("\r", "").trim(), !echo, answer) }
                return answer.get().also { main.post { Net.question = null } }
            }
        }
        core.connect(library.server(server.id), login)
            .also { connections[server.id] = it }
    }

    fun connected(id: String) = connections[id]?.closed() == false

    fun forget(id: String) {
        connections.remove(id)
    }
}
