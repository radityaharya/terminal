package app.terminal.phone.settings

import app.terminal.phone.ui.Toasts
import uniffi.terminal_core.CoreException

/** Runs a write of the settings, and says what went wrong when the core can't keep it. */
internal fun saving(write: () -> Unit): Boolean = try {
    write()
    true
} catch (failed: CoreException) {
    Toasts.show(failed.message ?: "Couldn’t save that.")
    false
}
