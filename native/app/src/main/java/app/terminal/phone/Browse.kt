package app.terminal.phone

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import androidx.core.net.toUri

/** Opens `address` in the app Android has for it. False when there is none. */
fun Context.browse(address: String): Boolean = try {
    startActivity(Intent(Intent.ACTION_VIEW, address.toUri()))
    true
} catch (missing: ActivityNotFoundException) {
    false
}
