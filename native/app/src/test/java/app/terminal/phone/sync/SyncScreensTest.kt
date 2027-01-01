package app.terminal.phone.sync

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import app.terminal.phone.PHONE
import app.terminal.phone.draw
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import uniffi.terminal_core.Picture

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = PHONE)
class SyncScreensTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private fun setup(name: String, state: SyncUiState.Setup, byHand: Boolean = false) = compose.draw(name) {
        SetupContent(state, SetupActions(), byHand)
    }

    @Test
    fun connect() = setup("sync-connect", SyncUiState.Setup(SetupStep.Connect))

    @Test
    @Config(qualifiers = "w393dp-h1200dp-420dpi")
    fun by_hand() = setup(
        "sync-by-hand",
        SyncUiState.Setup(SetupStep.Connect, problem = SyncState.words(JSONObject("""{"code":"bad_address","detail":null}"""))),
        byHand = true
    )

    @Test
    fun join() = setup("sync-join", SyncUiState.Setup(SetupStep.Passphrase(make = false), wrongPassphrase = "Wrong passphrase."))

    @Test
    fun make() = setup("sync-make", SyncUiState.Setup(SetupStep.Passphrase(make = true)))

    @Test
    fun review() = setup("sync-review", SyncUiState.Setup(SetupStep.Review(SyncPreview(38, 2, 1, 3, 4), false)))

    @Test
    fun review_empty() = setup("sync-review-empty", SyncUiState.Setup(SetupStep.Review(SyncPreview(), true), busy = true))

    @Test
    fun loading() = compose.draw("sync-loading") { LoadingContent {} }

    private val on = OnState(
        address = "0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com/terminal-sync",
        lastSync = "2 minutes ago",
        keys = true,
        localKeys = listOf(
            LocalKey("SHA256:qGB6qafE3wtKuYeODyPtTM0S6ElODjQNh1np7bmgtZ4", "work-laptop", "ssh-ed25519", true),
            LocalKey("SHA256:zz12345fE3wtKuYeODyPtTM0S6ElODjQNh1npabcd", "a-key-with-a-very-long-name-that-goes-on", "ssh-rsa", false)
        )
    )

    private fun on(name: String, state: OnState, problem: String? = null) = compose.draw(name) {
        OnContent(SyncUiState.On(state, problem = problem), OnActions())
    }

    @Test
    fun on() = on("sync-on", on)

    @Test
    @Config(qualifiers = "w393dp-h1500dp-420dpi")
    fun on_whole() = on("sync-on-whole", on.copy(needKeys = 3))

    @Test
    fun trouble() = on(
        "sync-trouble",
        on.copy(trouble = "Cloudflare refused the token. Enter a new one.", troubleCode = "refused", keys = false, needKeys = 1)
    )

    @Test
    fun token() = compose.draw("sync-token") {
        SecretContent(SecretKind.Token, "", {}, "", {}, false, null, {}, {})
    }

    @Test
    fun start_over() = compose.draw("sync-start-over") {
        SecretContent(SecretKind.StartOver, "a long passphrase", {
        }, "a long pasX", {}, false, "Not connected. Nothing was changed.", {}, {})
    }

    @Test
    fun code() = compose.draw("sync-code") {
        val width = 33
        val squares = ByteArray(width * width) { if ((it * 7 + it / width) % 3 == 0) 1 else 0 }
        CodeSheet(Result.success(Picture(width.toUInt(), squares)), {})
    }

    @Test
    fun bucket_keys() = compose.draw("sync-bucket-keys") {
        BucketKeysContent(
            Result.success(
                listOf(
                    BucketKey("SHA256:abcdefghijklmnop", "home-server", "ssh-ed25519", false),
                    BucketKey("SHA256:qrstuvwxyz012345", "broken", "", false)
                )
            ),
            null,
            null,
            {},
            {}
        )
    }

    @Test
    fun bucket_keys_failed() = compose.draw("sync-bucket-keys-failed") {
        BucketKeysContent(Result.failure(IllegalStateException("Not connected. Changes are kept and synced later.")), null, null, {}, {})
    }

    @Test
    fun bucket_name() {
        assertEquals("terminal-sync", on.bucket)
        assertEquals("wrong_passphrase", SyncState.code(Exception("""v1={"code":"wrong_passphrase"}""")))
        assertEquals(null, SyncState.code(Exception("Something broke.")))
    }

    @Test
    fun ago() {
        assertEquals("just now", SyncState.ago(1_000, 30_000))
        assertEquals("5 minutes ago", SyncState.ago(0, 5 * 60_000))
    }
}
