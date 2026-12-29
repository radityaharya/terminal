package app.terminal.phone.servers

import android.system.Os
import androidx.compose.runtime.mutableStateListOf
import app.terminal.phone.settings.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/** An ssh profile, as the desktop saves it. `port` 0 means the usual one. */
data class Saved(
    val id: String = UUID.randomUUID().toString(),
    val name: String = "",
    val host: String = "",
    val port: Int = 0,
    val user: String = "",
    val group: String = "",
    val identityFiles: List<String> = emptyList(),
    /** Ids of the profiles to go through, nearest first. */
    val jumps: List<String> = emptyList(),
) {
    val title get() = name.ifBlank { host }.plain()
    val address get() = ((if (user.isEmpty()) host else "$user@$host") + if (port == 0 || port == 22) "" else ":$port").plain()
}

/** Without the hidden characters that turn text around, so a name can't pass itself off as another. */
private fun String.plain() = replace(Regex("[\\p{Cc}\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]"), "")

private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
private fun JSONArray.strings() = (0 until length()).map { getString(it) }

/** The ssh profiles in the settings. */
class Servers(private val home: File) {
    val all = mutableStateListOf<Saved>()

    fun find(id: String) = all.firstOrNull { it.id == id }

    /** Reads them anew from the settings. */
    fun read(settings: JSONObject) {
        val profiles = settings.getJSONArray("profiles").objects()
        val read = profiles.mapNotNull { profile ->
            val target = profile.getJSONObject("target")
            if (target.getString("type") != "ssh") return@mapNotNull null
            val jumps = target.optJSONArray("jumps")?.objects().orEmpty()
            Saved(
                profile.getString("id"), profile.getString("name"), target.getString("host"),
                if (target.isNull("port")) 0 else target.getInt("port"), target.getString("user"), profile.getString("group"),
                target.getJSONArray("identityFiles").strings(), jumps.filter { it.getString("type") == "profile" }.map { it.getString("id") },
            )
        }
        all.clear()
        all.addAll(read)
    }

    /** A blank `key` keeps what there is. A pasted key gets a file of its own. */
    fun put(server: Saved, key: String) {
        var files = server.identityFiles
        if (key.isNotBlank()) {
            val into = File(home, ".ssh/phone-${server.id}").apply { parentFile?.mkdirs() }
            into.writeText(key.trim().replace("\r\n", "\n") + "\n")
            Os.chmod(into.path, "600".toInt(8))
            files = listOf("~/.ssh/phone-${server.id}")
        }
        Settings.change { settings ->
            val profiles = settings.getJSONArray("profiles")
            val old = profiles.objects().indexOfFirst { it.getString("id") == server.id }
            val profile = if (old >= 0) profiles.getJSONObject(old) else JSONObject().put("id", server.id).put("icon", "server").put("color", "").put("fixedTitle", false)
            val before = profile.optJSONObject("target")?.optJSONArray("jumps")
            // Jump hosts given by address are the desktop's to edit; they stay.
            val jumps = JSONArray()
            before?.objects()?.filter { it.getString("type") == "address" }?.forEach { jumps.put(it) }
            server.jumps.forEach { jumps.put(JSONObject().put("type", "profile").put("id", it)) }
            val target = JSONObject().put("type", "ssh").put("host", server.host).put("user", server.user)
                .put("port", if (server.port == 0) JSONObject.NULL else server.port).put("identityFiles", JSONArray(files)).put("jumps", jumps)
            profile.put("name", server.name.ifBlank { server.host }).put("group", server.group).put("target", target)
            if (old < 0) profiles.put(profile)
        }
    }

    fun remove(id: String) {
        Settings.change { settings ->
            val kept = settings.getJSONArray("profiles").objects().filter { it.getString("id") != id }
            settings.put("profiles", JSONArray(kept))
        }
        File(home, ".ssh/phone-$id").delete()
    }
}
