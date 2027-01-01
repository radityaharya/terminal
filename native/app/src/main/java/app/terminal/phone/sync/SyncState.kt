package app.terminal.phone.sync

import android.text.format.DateUtils
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONException
import org.json.JSONObject

/** What sync last reported, and its troubles in the desktop's words. */
class SyncState {
    var status by mutableStateOf(JSONObject())
        private set

    fun show(json: String) {
        status = JSONObject(json)
    }

    val on get() = status.optBoolean("on")
    val trouble: JSONObject? get() = status.optJSONObject("trouble")

    val summary: String
        get() = when {
            !on -> "Off"
            status.optBoolean("syncing") -> "Syncing…"
            trouble != null -> words(trouble!!)
            status.isNull("lastSync") -> "On, not synced yet"
            else -> "Synced " + ago(status.getLong("lastSync"), System.currentTimeMillis())
        }

    companion object {
        /** “just now” or “5 minutes ago”. */
        fun ago(then: Long, now: Long): String = if (now - then < 60_000) {
            "just now"
        } else {
            DateUtils.getRelativeTimeSpanString(then, now, DateUtils.MINUTE_IN_MILLIS).toString()
        }

        fun words(trouble: JSONObject): String {
            if (!trouble.isNull("detail")) return trouble.getString("detail")
            return when (trouble.optString("code")) {
                "offline" -> "Not connected. Changes are kept and synced later."
                "refused" -> "Cloudflare refused the token. Enter a new one."
                "clock" -> "This phone’s clock is wrong. Set it right, then sync again."
                "no_bucket" -> "This bucket doesn’t exist. Check its name in Cloudflare."
                "bad_address" -> "This isn’t an R2 address. It looks like https://<account>.r2.cloudflarestorage.com/<bucket>."
                "bad_code" -> "This isn’t a setup code. Copy the whole text from the other device."
                "wrong_passphrase" -> "Wrong passphrase."
                "vault_changed" -> "Sync was started over on another device. Enter its passphrase to join again."
                "vault_gone" -> "The synced data was deleted. Nothing here was changed."
                "damaged" -> "The synced data can’t be read. Nothing was changed. You can start over with what is on this phone."
                "newer_version" -> "Another device uses a newer version. Update this app."
                "too_large" -> "There is too much to sync. The limit is 4 MB."
                "busy" -> "Another device is syncing. Trying again soon."
                else -> "Something went wrong. Nothing was changed."
            }
        }

        /** The core’s code for an error, when it is a trouble rather than a sentence. */
        fun code(error: Throwable): String? = try {
            JSONObject(error.message.orEmpty().removePrefix("v1=")).optString("code")
        } catch (sentence: JSONException) {
            null
        }

        /** What an error from the core says: a trouble as JSON, or a sentence. */
        fun words(error: Throwable): String {
            val message = error.message.orEmpty().removePrefix("v1=")
            return runCatching { words(JSONObject(message)) }.getOrDefault(message.ifEmpty { "Something went wrong." })
        }
    }
}
