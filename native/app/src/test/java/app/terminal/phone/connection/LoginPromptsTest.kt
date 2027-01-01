package app.terminal.phone.connection

import app.terminal.phone.settings.Secrets
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class LoginPromptsTest {
    private class Memory : Secrets {
        val all = mutableMapOf<String, String>()

        override fun get(service: String, name: String) = all["$service $name"]

        override fun set(service: String, name: String, secret: String?): Boolean {
            if (secret == null) all.remove("$service $name") else all["$service $name"] = secret
            return true
        }

        override fun has(service: String, start: String) = all.keys.any { it.startsWith("$service $start") }

        override fun removeAll(service: String, start: String) {
            all.keys.removeAll { it.startsWith("$service $start") }
        }
    }

    private val secrets = Memory()
    private val prompts = LoginPrompts(secrets)

    /** Asks from another thread, as the core does, and answers what is shown with `answer`. */
    private fun ask(login: LoginPrompts.Conversation, question: String, answer: (Prompt) -> Unit): String? {
        val said = CompletableFuture.supplyAsync { login.ask(question, false) }
        while (!said.isDone) {
            ShadowLooper.idleMainLooper()
            prompts.current?.let(answer)
            Thread.sleep(5)
        }
        ShadowLooper.idleMainLooper()
        return said.get(1, TimeUnit.SECONDS)
    }

    private fun unasked(prompt: Prompt): Unit = throw AssertionError("Asked: ${prompt.text}")

    @Test
    fun `a password is kept once it let the person in, and used the next time`() {
        val first = prompts.Conversation("web") {}
        assertEquals("right", ask(first, PASSWORD) { it.answer("right", remember = true) })
        assertFalse("not before the login worked", prompts.remembers("web"))
        first.succeeded()
        assertTrue(prompts.remembers("web"))
        assertEquals("right", ask(prompts.Conversation("web") {}, PASSWORD, ::unasked))
    }

    @Test
    fun `a remembered password that no longer works is asked for again and replaced`() {
        secrets.set("login", "web/$PASSWORD", "old")
        val login = prompts.Conversation("web") {}
        assertEquals("old", ask(login, PASSWORD, ::unasked))
        val said = ask(login, PASSWORD) {
            assertEquals("The one remembered on this phone didn’t work.", it.problem)
            it.answer("new", remember = true)
        }
        assertEquals("new", said)
        login.succeeded()
        assertEquals("new", secrets.get("login", "web/$PASSWORD"))
    }

    @Test
    fun `servers don’t share passwords, and forgetting one leaves the others`() {
        secrets.set("login", "web/$PASSWORD", "a")
        secrets.set("login", "db/$PASSWORD", "b")
        prompts.forget("web")
        assertFalse(prompts.remembers("web"))
        assertTrue(prompts.remembers("db"))
    }

    @Test
    fun `giving up answers nothing, and a code can’t be remembered`() {
        val login = prompts.Conversation("web") {}
        assertNull(
            ask(login, "Verification code: ") {
                assertFalse(it.canRemember)
                it.giveUp()
            }
        )
    }

    @Test
    fun `two servers that ask at once take turns`() {
        val web = CompletableFuture.supplyAsync { prompts.Conversation("web") {}.ask("web password:", false) }
        while (prompts.current == null) ShadowLooper.idleMainLooper()
        val db = CompletableFuture.supplyAsync { prompts.Conversation("db") {}.ask("db password:", false) }
        while (!web.isDone || !db.isDone) {
            ShadowLooper.idleMainLooper()
            prompts.current?.let { it.answer(it.text) }
        }
        assertEquals("web password:" to "db password:", web.get() to db.get())
    }

    @Test
    fun `cancelling ends the open question and asks no more`() {
        val login = prompts.Conversation("web") {}
        val said = CompletableFuture.supplyAsync { login.ask(PASSWORD, false) }
        while (prompts.current == null) ShadowLooper.idleMainLooper()
        login.cancel()
        assertNull(said.get(5, TimeUnit.SECONDS))
        assertNull(CompletableFuture.supplyAsync { login.ask("again:", false) }.get(5, TimeUnit.SECONDS))
        ShadowLooper.idleMainLooper()
        assertNull(prompts.current)
    }

    private companion object {
        const val PASSWORD = "deploy@web’s password:"
    }
}
