package app.terminal.phone.servers

/** Whether there is a way into a host right now. */
enum class Link { None, Connecting, Connected }

/** A host as a row shows it. */
data class Host(
    val id: String,
    val title: String,
    val address: String,
    val group: String = "",
    val icon: String = "server",
    val color: String = "",
    val link: Link = Link.None
)

fun Saved.asHost(link: Link = Link.None) = Host(id, title, address, group.trim(), icon, color, link)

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

/** The key of the filter that shows everything. */
const val ALL = ""

/** How many hosts “Recent” has at most. */
private const val RECENT = 4
private const val ALL_IN_SIGHT = 8
private const val CHIP_LONGEST = 24

/** The hosts that were last connected to, newest first. */
fun recentOf(servers: List<Saved>, lastUsed: Map<String, Long>): List<Saved> =
    servers.filter { it.id in lastUsed }.sortedByDescending { lastUsed.getValue(it.id) }.take(RECENT)

private fun groupsOf(servers: List<Saved>) =
    servers.map { it.group.trim() }.filter { it.isNotEmpty() }.distinct().sortedWith(String.CASE_INSENSITIVE_ORDER)

/** The group filters, each with its key and label. None when there is nothing to choose between. */
fun chipsFor(servers: List<Saved>): List<Pair<String, String>> {
    val groups = groupsOf(servers)
    if (groups.isEmpty()) return emptyList()
    return listOf(ALL to "All") + groups.map {
        it to if (it.length > CHIP_LONGEST) it.take(CHIP_LONGEST).trimEnd() + "…" else it
    }
}

fun quickFor(query: String, servers: List<Saved>): Quick? {
    val target = parseSshTarget(query) ?: return null
    if (target.user.isEmpty()) return Quick.NeedsUser.takeIf { target.explicit || target.port != null }
    val saved = servers.firstOrNull {
        it.host.equals(target.host, ignoreCase = true) && it.user == target.user && it.port.orUsual() == (target.port ?: 22)
    }
    return Quick.Connect(target, saved?.id, saved?.title)
}

private fun Int.orUsual() = if (this == 0) 22 else this

/** The hosts as the list shows them: what matches the search, or the chosen group, or everything. */
fun hostList(
    servers: List<Saved>,
    query: String,
    group: String,
    collapsed: Set<String>,
    lastUsed: Map<String, Long>,
    link: (Saved) -> Link
): HostList {
    if (servers.isEmpty()) return HostList.NoHosts
    val byName = servers.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.title })
    fun rows(of: List<Saved>) = of.map { it.asHost(link(it)) }

    if (query.isNotBlank()) {
        val found = search(byName, query.trim())
        if (found.isEmpty()) return HostList.NoMatch(query.trim())
        return HostList.Sections(listOf(Section("found", null, rows(found), found.size)))
    }
    val groups = groupsOf(servers)
    if (group in groups) {
        val members = byName.filter { it.group.trim() == group }
        return HostList.Sections(listOf(Section("group:$group", group, rows(members), members.size)))
    }
    val sections = buildList {
        val recent = recentOf(byName, lastUsed)
        // With fewer they are all in sight anyway, and would only be there twice.
        if (servers.size > ALL_IN_SIGHT && recent.isNotEmpty()) add(Section("recent", "Recent", rows(recent), recent.size))
        for (name in groups + "") {
            val members = byName.filter { it.group.trim() == name }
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
