package app.terminal.phone.connection

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.mutableStateListOf
import app.terminal.phone.settings.Secrets
import java.util.concurrent.CompletableFuture
import uniffi.terminal_core.Login

/** Something a login wants to know before it can go on. */
class Prompt(
    /** The id of the host the person is connecting to, which may ask through another one. */
    val serverId: String,
    val text: String,
    val kind: Kind,
    private val reply: CompletableFuture<Reply?>,
    /** Why it is asked again, after an answer that didn't do. */
    val problem: String? = null
) {
    enum class Kind {
        /** Whether to trust a server that wasn't seen before. */
        Trust,
        Password,
        Passphrase,

        /** Anything else the server asks, such as a code. */
        Other,
        OtherSecret
    }

    class Reply(val text: String, val remember: Boolean)

    val canRemember get() = kind == Kind.Password || kind == Kind.Passphrase

    fun answer(text: String, remember: Boolean = false) {
        reply.complete(Reply(text, remember))
    }

    fun giveUp() {
        reply.complete(null)
    }

    /** Blocks until there is an answer, or null when the person gave up. */
    internal fun await(): Reply? = reply.get()
}

/** Brings the questions of a login to the person, and answers those they had remembered. */
class LoginPrompts(private val secrets: Secrets) {
    private val main = Handler(Looper.getMainLooper())

    /** Several servers may ask at once. Each waits for its turn. */
    private val waiting = mutableStateListOf<Prompt>()

    /** The question that is open right now. The app shows it over whatever screen is up. */
    val current: Prompt? get() = waiting.firstOrNull()

    /** The person's side of one login to `serverId`. Its `ask` blocks until there is an answer. */
    inner class Conversation(private val serverId: String, private val onSay: (String) -> Unit) : Login {
        private val used = mutableSetOf<String>()
        private val toRemember = mutableMapOf<String, String>()
        private var open: Prompt? = null

        /** The question that was last answered from memory. */
        private var remembered: String? = null
        private var cancelled = false

        override fun say(text: String) = onSay(text)

        override fun ask(question: String, echo: Boolean): String? {
            val text = question.replace("\r", "").trim()
            val name = "$serverId/$text"
            val problem = if (used.add(name)) {
                secrets.get(SERVICE, name)?.let {
                    remembered = name
                    return it
                }
                null
            } else if (remembered == name) {
                remembered = null
                "The one remembered on this phone didn’t work."
            } else {
                "That didn’t work. Try again."
            }
            val reply = put(Prompt(serverId, text, kindOf(text, echo), CompletableFuture(), problem), ::opened) ?: return null
            if (reply.remember) toRemember[name] = reply.text else toRemember.remove(name)
            return reply.text
        }

        /** Answers this and all later questions with nothing. */
        @Synchronized
        fun cancel() {
            cancelled = true
            open?.giveUp()
        }

        @Synchronized
        private fun opened(prompt: Prompt) {
            open = prompt
            if (cancelled) prompt.giveUp()
        }

        /** Only what got the person in is kept. */
        fun succeeded() = toRemember.forEach { (name, secret) -> secrets.set(SERVICE, name, secret) }
    }

    fun forget(serverId: String) = secrets.removeAll(SERVICE, "$serverId/")

    fun remembers(serverId: String) = secrets.has(SERVICE, "$serverId/")

    private fun put(prompt: Prompt, onOpen: (Prompt) -> Unit): Prompt.Reply? {
        onOpen(prompt)
        main.post { waiting.add(prompt) }
        return prompt.await().also { main.post { waiting.remove(prompt) } }
    }

    private fun kindOf(text: String, echo: Boolean) = when {
        echo && "(yes/no)" in text -> Prompt.Kind.Trust
        echo -> Prompt.Kind.Other
        "passphrase" in text -> Prompt.Kind.Passphrase
        "password" in text.lowercase() -> Prompt.Kind.Password
        else -> Prompt.Kind.OtherSecret
    }

    private companion object {
        const val SERVICE = "login"
    }
}
