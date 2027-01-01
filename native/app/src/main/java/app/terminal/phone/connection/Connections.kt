package app.terminal.phone.connection

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import app.terminal.phone.servers.Saved
import java.util.concurrent.ConcurrentHashMap
import uniffi.terminal_core.Connection
import uniffi.terminal_core.Core
import uniffi.terminal_core.CoreException
import uniffi.terminal_core.Profiles

/** One login per server, shared by its terminals and tools. */
class Connections(private val app: Context, private val core: Core, private val profiles: Profiles, private val prompts: LoginPrompts) {
    /** One try at logging in, for whoever may lose interest in it. */
    class Login(val onSay: (String) -> Unit = {}) {
        private var conversation: LoginPrompts.Conversation? = null
        private var cancelled = false

        @Synchronized
        internal fun begin(conversation: LoginPrompts.Conversation) {
            this.conversation = conversation
            if (cancelled) conversation.cancel()
        }

        /** Asks the person nothing more, which ends a login that needs to. */
        @Synchronized
        fun cancel() {
            cancelled = true
            conversation?.cancel()
        }
    }

    private val open = ConcurrentHashMap<String, Connection>()
    private val locks = ConcurrentHashMap<String, Any>()

    /**
     * The connection to a server, logging in if there is none. Blocks: call it off the main thread.
     * Throws [CoreException] with a sentence for the person.
     */
    fun get(server: Saved, login: Login = Login()): Connection = synchronized(locks.getOrPut(server.id) { Any() }) {
        open[server.id]?.takeIf { !it.closed() }?.let { return it }
        val conversation = prompts.Conversation(server.id, login.onSay)
        login.begin(conversation)
        try {
            core.connect(profiles.server(server.id), conversation).also {
                open[server.id] = it
                conversation.succeeded()
            }
        } catch (failed: CoreException) {
            val why = failed.message.orEmpty()
            // Android drops these connections without saying that it was Android.
            if (mayReachLocalNetwork() || isRefusal(why)) throw failed
            throw CoreException.Failed(
                "$why If this server is on your own network, let Terminal use “Nearby devices” in Android’s settings."
            )
        }
    }

    fun isOpen(serverId: String) = open[serverId]?.closed() == false

    /** The next use logs in anew. Terminals that are open stay as they are. */
    fun forget(serverId: String) {
        open.remove(serverId)
    }

    /** From Android 17 on, an app has to ask before it may reach anything on the home network or a VPN. */
    private fun mayReachLocalNetwork() =
        Build.VERSION.SDK_INT < 37 || app.checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED

    companion object {
        /** Whether a failure means that the server turned the login down, so that trying again won't help. */
        fun isRefusal(why: String) = "permission denied (" in why
    }
}
