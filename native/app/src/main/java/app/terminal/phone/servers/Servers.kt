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
    // Made once: a list reads them for every row and for every comparison while it sorts.
    val title: String = name.ifBlank { host }.plain()
    val address: String = run {
        val usual = port == 0 || port == 22
        // Without brackets the port of an IPv6 address would read as part of it.
        val where = if (!usual && ':' in host) "[$host]" else host
        val login = if (user.isEmpty()) where else "$user@$where"
        (if (usual) login else "$login:$port").plain()
    }
}

/** Characters that aren't seen but turn text around. */
private val HIDDEN = Regex("[\\p{Cc}\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]")

/** Without what lets a name pass itself off as another. */
private fun String.plain() = replace(HIDDEN, "")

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

    /** What [remove] took out, with all that the profile said, so that [restore] can put it back. */
    class Removed(val id: String, val profile: String, val index: Int, val key: String?)

    /** Takes a server out of the settings. Its key file stays until [discard]. */
    fun remove(id: String): Removed? {
        var taken: Pair<Int, String>? = null
        settings.change { settings ->
            val list = settings.getJSONArray("profiles").objects()
            val index = list.indexOfFirst { it.getString("id") == id }
            if (index >= 0) taken = index to list[index].toString()
            settings.put("profiles", JSONArray(list.filter { it.getString("id") != id }))
        }
        val (index, profile) = taken ?: return null
        val removed = Removed(id, profile, index, profiles.serverKey(id))
        profiles.chooseServerKey(id, null)
        return removed
    }

    fun restore(removed: Removed) {
        settings.change { settings ->
            val list = settings.getJSONArray("profiles").objects().toMutableList()
            list.add(removed.index.coerceAtMost(list.size), JSONObject(removed.profile))
            settings.put("profiles", JSONArray(list))
        }
        profiles.chooseServerKey(removed.id, removed.key)
    }

    /** Deletes the key this phone made for a removed server, unless another one signs in with it. */
    fun discard(id: String) {
        val own = File(home, ".ssh/phone-$id")
        if (all.none { profiles.serverKey(it.id)?.endsWith("phone-$id") == true }) own.delete()
    }

    /** A second server with all that the first one has, called `name`. Returns its id. */
    fun duplicate(id: String, name: String): String {
        val copy = UUID.randomUUID().toString()
        settings.change { settings ->
            val list = settings.getJSONArray("profiles")
            val old = list.objects().firstOrNull { it.getString("id") == id } ?: return@change
            list.put(JSONObject(old.toString()).put("id", copy).put("name", name))
        }
        profiles.serverKey(id)?.let { profiles.chooseServerKey(copy, it) }
        return copy
    }
}
