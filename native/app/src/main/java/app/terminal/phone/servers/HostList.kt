package app.terminal.phone.servers

/** Whether there is a way into a host right now. */
enum class Link { None, Connecting, Connected }

/** A host as a row shows it. */
data class Host(
    val id: String,
    val title: String,
    val address: String,
    val group: String = "",
    val mark: Mark = Mark.of(title),
    val link: Link = Link.None,
    /** How long ago it was last opened, such as “2h”. */
    val used: String = ""
)

fun Saved.asHost(link: Link = Link.None, used: String = "") = Host(id, title, address, group.trim(), Mark.of(title, color), link, used)

/** A part of the list with a heading. `collapsed` is null when the part can't be folded away. */
data class Section(val key: String, val title: String?, val hosts: List<Host>, val count: Int, val collapsed: Boolean? = null)

/** What the search field offers to do with an address that was typed into it. */
sealed interface Quick {
    /** `savedAs` is the name of the host that already has this address. */
    data class Connect(val target: SshTarget, val savedId: String? = null, val savedAs: String? = null) : Quick

    data object NeedsUser : Quick
}

sealed interface HostList {
    data object NoHosts : HostList

    data class NoMatch(val query: String) : HostList

    data class Sections(val sections: List<Section>) : HostList
}

/** How many hosts “Recent” has at most. */
private const val RECENT = 4
private const val ALL_IN_SIGHT = 8

/** The hosts that were last connected to, newest first. */
fun recentOf(servers: List<Saved>, lastUsed: Map<String, Long>): List<Saved> =
    servers.filter { it.id in lastUsed }.sortedByDescending { lastUsed.getValue(it.id) }.take(RECENT)

private fun groupsOf(servers: List<Saved>) =
    servers.map { it.group.trim() }.filter { it.isNotEmpty() }.distinct().sortedWith(String.CASE_INSENSITIVE_ORDER)

fun quickFor(query: String, servers: List<Saved>): Quick? {
    val target = parseSshTarget(query) ?: return null
    if (target.user.isEmpty()) return Quick.NeedsUser.takeIf { target.explicit || target.port != null }
    val saved = servers.firstOrNull {
        it.host.equals(target.host, ignoreCase = true) && it.user == target.user && it.port.orUsual() == (target.port ?: 22)
    }
    return Quick.Connect(target, saved?.id, saved?.title)
}

private fun Int.orUsual() = if (this == 0) 22 else this

/** The hosts as the list shows them: what matches the search, or everything. */
fun hostList(
    servers: List<Saved>,
    query: String,
    collapsed: Set<String>,
    lastUsed: Map<String, Long>,
    /** Those with a terminal open, which are above the list already. */
    open: Set<String> = emptySet(),
    now: Long = System.currentTimeMillis(),
    link: (Saved) -> Link
): HostList {
    if (servers.isEmpty()) return HostList.NoHosts
    val byName = servers.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.title })
    fun rows(of: List<Saved>) = of.map { it.asHost(link(it), lastUsed[it.id]?.let { at -> ago(now - at) }.orEmpty()) }

    if (query.isNotBlank()) {
        val found = search(byName, query.trim())
        if (found.isEmpty()) return HostList.NoMatch(query.trim())
        return HostList.Sections(listOf(Section("found", null, rows(found), found.size)))
    }
    val groups = groupsOf(servers)
    val rest = byName.filter { it.id !in open }
    val sections = buildList {
        val recent = recentOf(rest, lastUsed)
        // With fewer they are all in sight anyway, and would only be there twice.
        if (servers.size > ALL_IN_SIGHT && recent.isNotEmpty()) add(Section("recent", "Recent", rows(recent), recent.size))
        for (name in groups + "") {
            val members = rest.filter { it.group.trim() == name }
            if (members.isEmpty()) continue
            val key = "group:$name"
            if (groups.isEmpty()) {
                add(Section(key, "All hosts".takeIf { isNotEmpty() }, rows(members), members.size))
            } else {
                val folded = name in collapsed
                add(Section(key, name.ifEmpty { "No group" }, if (folded) emptyList() else rows(members), members.size, folded))
            }
        }
    }
    return HostList.Sections(sections)
}

private const val HOUR = 60L
private const val DAY = 24 * HOUR

/** A span of time in as few letters as it takes. */
fun ago(millis: Long): String {
    val minutes = millis.coerceAtLeast(0) / 60_000
    val days = minutes / DAY
    return when {
        minutes < 1 -> "now"
        minutes < HOUR -> "${minutes}m"
        minutes < DAY -> "${minutes / HOUR}h"
        days < 7 -> "${days}d"
        days < 30 -> "${days / 7}w"
        days < 365 -> "${days / 30}mo"
        else -> "${days / 365}y"
    }
}

/** Names that start with what was typed come first, then those that have it, then addresses and groups. */
private fun search(servers: List<Saved>, query: String): List<Saved> {
    val target = parseSshTarget(query)?.takeIf { it.user.isNotEmpty() || it.explicit }
    val wanted = target?.let { if (it.user.isEmpty()) it.host else "${it.user}@${it.host}" } ?: query
    fun rank(server: Saved) = when {
        server.title.startsWith(wanted, ignoreCase = true) -> 0
        server.title.contains(wanted, ignoreCase = true) -> 1
        server.address.contains(wanted, ignoreCase = true) || server.group.contains(wanted, ignoreCase = true) -> 2
        else -> null
    }
    return servers.mapNotNull { server -> rank(server)?.let { it to server } }.sortedBy { it.first }.map { it.second }
}
