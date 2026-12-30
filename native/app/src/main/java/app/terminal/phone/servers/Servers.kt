package app.terminal.phone.servers

import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import app.terminal.phone.settings.Settings
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import uniffi.terminal_core.Profiles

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
    val icon: String = "server",
    /** `#rrggbb` or empty. */
    val color: String = ""
) {
    val title get() = name.ifBlank { host }.plain()
    val address get() = ((if (user.isEmpty()) host else "$user@$host") + if (port == 0 || port == 22) "" else ":$port").plain()
}

/** Without the hidden characters that turn text around, so a name can't pass itself off as another. */
private fun String.plain() = replace(Regex("[\\p{Cc}\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]"), "")

private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
private fun JSONArray.strings() = (0 until length()).map { getString(it) }

/** The ssh profiles in the settings. */
class Servers(private val home: File, private val settings: Settings, private val profiles: Profiles) {
    val all: List<Saved> by derivedStateOf { read(settings.now) }

    fun find(id: String) = all.firstOrNull { it.id == id }

    private fun read(settings: JSONObject): List<Saved> = settings.getJSONArray("profiles").objects().mapNotNull { profile ->
        val target = profile.getJSONObject("target")
        if (target.getString("type") != "ssh") return@mapNotNull null
        val jumps = target.optJSONArray("jumps")?.objects().orEmpty()
        Saved(
            profile.getString("id"), profile.getString("name"), target.getString("host"),
            if (target.isNull("port")) 0 else target.getInt("port"), target.getString("user"), profile.getString("group"),
            target.getJSONArray("identityFiles").strings(),
            jumps.filter {
                it.getString("type") == "profile"
            }.map { it.getString("id") },
            profile.optString("icon", "server"), profile.optString("color")
        )
    }

    fun put(server: Saved) {
        // Earlier versions put the phone's own key in the profile, where sync took it to computers
        // that don't have it.
        val own = "~/.ssh/phone-${server.id}"
        if (own in server.identityFiles && profiles.serverKey(server.id) == null) profiles.chooseServerKey(server.id, own)
        val files = server.identityFiles - own
        settings.change { settings ->
            val list = settings.getJSONArray("profiles")
            val old = list.objects().indexOfFirst { it.getString("id") == server.id }
            val profile = if (old >=
                0
            ) {
                list.getJSONObject(old)
            } else {
                JSONObject().put("id", server.id).put("icon", "server").put("color", "").put("fixedTitle", false)
            }
            val before = profile.optJSONObject("target")?.optJSONArray("jumps")
            // Jump hosts given by address are the desktop's to edit; they stay.
            val jumps = JSONArray()
            before?.objects()?.filter { it.getString("type") == "address" }?.forEach { jumps.put(it) }
            server.jumps.forEach { jumps.put(JSONObject().put("type", "profile").put("id", it)) }
            val target = JSONObject().put("type", "ssh").put("host", server.host).put("user", server.user)
                .put(
                    "port",
                    if (server.port ==
                        0
                    ) {
                        JSONObject.NULL
                    } else {
                        server.port
                    }
                ).put("identityFiles", JSONArray(files)).put("jumps", jumps)
            profile.put("name", server.name.ifBlank { server.host }).put("group", server.group).put("target", target)
            if (old < 0) list.put(profile)
        }
    }

    fun remove(id: String) {
        settings.change { settings ->
            val kept = settings.getJSONArray("profiles").objects().filter { it.getString("id") != id }
            settings.put("profiles", JSONArray(kept))
        }
        profiles.chooseServerKey(id, null)
        File(home, ".ssh/phone-$id").delete()
    }
}
