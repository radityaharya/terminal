package app.terminal.phone.keys

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import app.terminal.phone.sync.BucketKey
import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.terminal_core.KeyText
import uniffi.terminal_core.PhoneKey

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class KeysScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    @get:Rule
    val folder = TemporaryFolder()

    private fun key(name: String, kind: String = "ssh-ed25519", locked: Boolean = false) = PhoneKey(
        name,
        "~/.ssh/$name",
        kind,
        "SHA256:qGB6qafE3wtKuYeODyPtTM0S6ElODjQNh1np7bmgtZ4$name",
        "$kind AAAAC3NzaC1lZDI1NTE5AAAAIJ7example0example0example0example0example0 $name",
        locked
    )

    private val items = listOf(
        KeyItem(key("work-laptop"), listOf("build-01", "db-01", "web-01", "web-02")),
        KeyItem(key("id_rsa", "ssh-rsa", true), listOf("مخدم الإنتاج")),
        KeyItem(key("a-key-with-a-very-long-name-that-has-to-be-cut-off-somewhere.example", "ecdsa-sha2-nistp256")),
        KeyItem(key("deploy"), listOf("h".repeat(60) + ".example.com"))
    )

    private fun screen(name: String, state: KeysState) = compose.draw(name) {
        KeysContent(state, {}, {}, {}, {}, {}, {})
    }

    @Test
    fun filled() = screen("keys-filled", KeysState(items))

    @Test
    fun empty() = screen("keys-empty", KeysState(emptyList(), FromSync.Off))

    @Test
    fun loading() = screen("keys-loading", KeysState())

    @Test
    fun offered() = screen(
        "keys-offered",
        KeysState(items.take(1), FromSync.Offer(listOf(BucketKey("SHA256:abcdefghijklmnop", "home-server", "ssh-ed25519", false))))
    )

    @Test
    fun failed() = screen(
        "keys-failed",
        KeysState(items.take(1), FromSync.Failed("Cloudflare refused the token. Enter a new one."), "That isn’t a key on this phone.")
    )

    @Test
    fun unread() = screen("keys-unread", KeysState(emptyList(), problem = "Couldn’t read the keys on this phone."))

    @Test
    fun detail() = compose.draw("keys-detail") { KeyDetail(items[0], KeyActions()) }

    @Test
    @Config(qualifiers = "w393dp-h1400dp-420dpi")
    fun detail_whole() = compose.draw("keys-detail-whole") { KeyDetail(items[1], KeyActions()) }

    @Test
    fun install() = compose.draw("keys-install") { InstallKeySheet(items[0].key) {} }

    private fun add(name: String, draft: Draft) = compose.draw(name) { AddKeyContent(draft) }

    @Test
    fun add_start() = add("keys-add", Draft())

    @Test
    fun add_making() = add("keys-add-making", Draft(name = "phone-key", making = true))

    @Test
    fun add_ready() = add("keys-add-ready", Draft(KeyText.Ready("ssh-ed25519", items[0].key.fingerprint), "id_ed25519"))

    @Test
    fun add_locked() =
        add("keys-add-locked", Draft(KeyText.Locked, "id_rsa", "secret", wrongPassphrase = "That passphrase didn’t open the key."))

    @Test
    fun add_wrong() = add("keys-add-wrong", Draft(KeyText.Wrong("That is the public half. The private key is the file without “.pub”.")))

    @Test
    fun pick() = compose.draw("keys-pick") { PickKeyContent(items.map { it.key }, items[1].key.path, {}, {}, {}) }

    @Test
    fun words() {
        assertEquals("Used by a and b", usedBy(listOf("a", "b")))
        assertEquals("Used by a, b and 2 more", usedBy(listOf("a", "b", "c", "d")))
        assertEquals("qGB6qa…gtZ4", shortPrint("SHA256:qGB6qafE3wtKuYeODyPtTM0S6ElODjQNh1np7bmgtZ4"))
    }

    /** The command is run by a real shell, against a home of its own. */
    @Test
    fun install_command_adds_the_key_once() {
        val home = folder.newFolder()
        val file = File(home, ".ssh/authorized_keys")
        fun run(line: String) {
            val shell = ProcessBuilder("sh", "-c", installCommand(line)).apply { environment()["HOME"] = home.path }
            assertEquals(0, shell.start().waitFor())
        }
        run("ssh-ed25519 AAAAone it's-mine")
        assertEquals("ssh-ed25519 AAAAone it's-mine\n", file.readText())
        // No newline at the end, as a hand-edited file may be.
        file.writeText("ssh-rsa AAAAold other")
        run("ssh-ed25519 AAAAone phone")
        run("ssh-ed25519 AAAAone another-name")
        assertEquals("ssh-rsa AAAAold other\nssh-ed25519 AAAAone phone\n", file.readText())
        assertEquals("rwx------", permissions(File(home, ".ssh")))
        assertEquals("rw-------", permissions(file))
    }

    private fun permissions(file: File) = PosixFilePermissions.toString(Files.getPosixFilePermissions(file.toPath()))
}
