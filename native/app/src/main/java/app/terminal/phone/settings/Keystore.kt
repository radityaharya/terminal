package app.terminal.phone.settings

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import uniffi.terminal_core.Vault

/** Secrets, sealed by a key that never leaves the phone's keystore. */
class Keystore(context: Context) : Vault {
    private val saved = context.getSharedPreferences("secrets", Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as SecretKey?)?.let { return it }
        val make = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        make.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(
                    KeyProperties.BLOCK_MODE_GCM
                ).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build()
        )
        return make.generateKey()
    }

    override fun get(service: String, name: String): String? = runCatching {
        val (iv, sealed) = saved.getString("$service $name", null)!!.split(":").map { Base64.decode(it, Base64.NO_WRAP) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
        String(cipher.doFinal(sealed))
    }.getOrNull()

    override fun set(service: String, name: String, secret: String?): Boolean = runCatching {
        val edit = saved.edit()
        if (secret == null) {
            edit.remove("$service $name")
        } else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
            val sealed = cipher.doFinal(secret.toByteArray())
            edit.putString("$service $name", listOf(cipher.iv, sealed).joinToString(":") { Base64.encodeToString(it, Base64.NO_WRAP) })
        }
        edit.commit()
    }.getOrDefault(false)

    fun has(service: String, start: String) = saved.all.keys.any { it.startsWith("$service $start") }

    /** Removes every secret whose name begins with `start`. */
    fun removeAll(service: String, start: String) {
        val edit = saved.edit()
        saved.all.keys.filter { it.startsWith("$service $start") }.forEach(edit::remove)
        edit.apply()
    }

    private companion object {
        const val ALIAS = "terminal-sync"
    }
}
