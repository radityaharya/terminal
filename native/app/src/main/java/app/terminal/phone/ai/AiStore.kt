package app.terminal.phone.ai

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The AI server: its address, its model, and its key. The address and model are plain. The key is
 * sealed with an AES-GCM key that stays in AndroidKeyStore, and is never shown or logged.
 */
object AiStore {
    private const val ALIAS = "terminal-ai-key"
    private var saved: SharedPreferences? = null

    var url by mutableStateOf("")
        private set
    var model by mutableStateOf("")
        private set
    var keySaved by mutableStateOf(false)
        private set

    /** Reads the saved settings once. Safe to call again. */
    fun load(context: Context) {
        if (saved != null) return
        val prefs = context.getSharedPreferences("ai", Context.MODE_PRIVATE)
        saved = prefs
        url = prefs.getString("url", "").orEmpty()
        model = prefs.getString("model", "").orEmpty()
        keySaved = prefs.contains("key")
    }

    /** Saves the address and model. The address must already have passed `AiApi.problem`. */
    fun saveServer(address: String, chosen: String) {
        val prefs = saved ?: return
        val base = AiApi.base(address)
        val name = chosen.trim()
        prefs.edit().putString("url", base).putString("model", name).apply()
        url = base
        model = name
    }

    /** False when the key couldn't be sealed; nothing is saved then. */
    fun saveKey(key: String): Boolean {
        val prefs = saved ?: return false
        val sealed = try {
            seal(key.trim())
        } catch (e: Exception) {
            return false
        }
        prefs.edit().putString("key", sealed).apply()
        keySaved = true
        return true
    }

    fun removeKey() {
        saved?.edit()?.remove("key")?.apply()
        keySaved = false
    }

    /** The saved key in clear, for one request. Null when none is saved. */
    fun savedKey(): String? {
        val sealed = saved?.getString("key", null) ?: return null
        return try {
            open(sealed)
        } catch (e: Exception) {
            throw AiFailure("The saved key can’t be read. Save it again in AI settings.")
        }
    }

    /** What a request needs. Throws `AiFailure` with what to fix first. */
    fun config(): AiConfig {
        if (url.isBlank()) throw AiFailure("Set up the server in AI settings first.")
        AiApi.problem(url)?.let { throw AiFailure(it) }
        if (model.isBlank()) throw AiFailure("Choose a model in AI settings first.")
        return AiConfig(AiApi.base(url), model, savedKey())
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    /** `iv:ciphertext`, both in base64. */
    private fun seal(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val data = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(data, Base64.NO_WRAP)
    }

    private fun open(sealed: String): String {
        val parts = sealed.split(":", limit = 2)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)))
        return String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), Charsets.UTF_8)
    }
}
