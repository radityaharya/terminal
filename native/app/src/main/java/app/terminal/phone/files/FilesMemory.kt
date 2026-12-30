package app.terminal.phone.files

import android.content.SharedPreferences
import androidx.core.content.edit

/** How this person likes to see files, kept on this phone. */
internal class FilesMemory(private val store: SharedPreferences) {
    var sort: SortBy
        get() = SortBy.entries.firstOrNull { it.name == store.getString("sort", null) } ?: SortBy.Name
        set(value) = store.edit { putString("sort", value.name) }

    var hidden: Boolean
        get() = store.getBoolean("hidden", false)
        set(value) = store.edit { putBoolean("hidden", value) }

    var wrap: Boolean
        get() = store.getBoolean("wrap", true)
        set(value) = store.edit { putBoolean("wrap", value) }
}
