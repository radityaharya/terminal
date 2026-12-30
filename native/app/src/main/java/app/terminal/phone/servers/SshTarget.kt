package app.terminal.phone.servers

/** Where an address or an `ssh` command leads. `user` is empty and `port` null when it doesn't say. */
data class SshTarget(
    val user: String,
    val host: String,
    val port: Int?,
    /** Written as an `ssh` command or an `ssh://` address, so it is surely meant to be connected to. */
    val explicit: Boolean = false
)

private val SPACES = Regex("\\s+")
private val NAME = Regex("[\\p{L}\\p{M}\\p{N}._-]+")
private val IPV6 = Regex("[0-9a-fA-F:.]*:[0-9a-fA-F:.]*:[0-9a-fA-F:.]*(%[\\w.-]+)?")
private val SAFE_IN_SHELL = Regex("[\\p{L}\\p{N}@%+=:,./\\[\\]_-]+")

/** The options of `ssh` that take a word after them, which is not the address. */
private const val WITH_VALUE = "bcDEeFIiJLmOoQRSWw"

/**
 * Reads `user@host`, `host:port`, `[::1]:22`, `ssh://user@host:port` and commands such as
 * `ssh -p 2222 user@host`. Null for anything else, such as a command to run on the server.
 */
fun parseSshTarget(text: String): SshTarget? {
    val words = text.trim().removePrefix("$ ").split(SPACES).filter { it.isNotEmpty() }
    val command = words.firstOrNull() == "ssh"
    var address: String? = null
    var login: String? = null
    var port: Int? = null
    val rest = words.drop(if (command) 1 else 0).iterator()
    while (rest.hasNext()) {
        val word = rest.next()
        if (!word.startsWith("-") || word.length < 2) {
            if (address != null) return null
            address = word
            continue
        }
        val option = word[1]
        val takesValue = option == 'p' || option == 'l' || option in WITH_VALUE
        val value = when {
            !takesValue -> null
            word.length > 2 -> word.substring(2)
            rest.hasNext() -> rest.next()
            else -> return null
        }
        if (option == 'p') port = value?.toPort() ?: return null
        if (option == 'l') login = value
    }
    val target = address?.let { read(it, command) } ?: return null
    return target.copy(user = target.user.ifEmpty { login.orEmpty() }, port = port ?: target.port)
}

private fun String.toPort() = toIntOrNull()?.takeIf { it in 1..65535 }

private fun read(address: String, command: Boolean): SshTarget? {
    val url = address.startsWith("ssh://", ignoreCase = true)
    val authority = if (url) address.substring("ssh://".length).trimEnd('/') else address
    val at = authority.lastIndexOf('@')
    val user = if (at < 0) "" else authority.substring(0, at)
    if (at == 0 || user.any { it == ':' || it == '/' }) return null
    val (host, port) = hostAndPort(authority.substring(at + 1)) ?: return null
    return SshTarget(user, host, port, explicit = command || url)
}

private fun hostAndPort(text: String): Pair<String, Int?>? {
    if (text.startsWith("[")) {
        val end = text.indexOf(']')
        if (end < 0) return null
        val host = text.substring(1, end)
        val after = text.substring(end + 1)
        if (!IPV6.matches(host)) return null
        return if (after.isEmpty()) host to null else after.removePrefix(":").toPort()?.takeIf { after[0] == ':' }?.let { host to it }
    }
    if (IPV6.matches(text)) return text to null
    val colon = text.indexOf(':')
    val host = if (colon < 0) text else text.substring(0, colon)
    if (!NAME.matches(host) || host.startsWith("-")) return null
    return if (colon < 0) host to null else text.substring(colon + 1).toPort()?.let { host to it }
}

/** The command that does on a computer what tapping the server does here. */
fun sshCommand(server: Saved, jumps: List<Saved>): String {
    fun login(to: Saved) = if (to.user.isEmpty()) to.host else "${to.user}@${to.host}"
    fun hop(to: Saved): String {
        val host = if (':' in to.host) "[${to.host}]" else to.host
        val user = if (to.user.isEmpty()) "" else "${to.user}@"
        return user + host + if (to.port == 0 || to.port == 22) "" else ":${to.port}"
    }
    val words = buildList {
        add("ssh")
        if (jumps.isNotEmpty()) {
            add("-J")
            add(quoted(jumps.joinToString(",", transform = ::hop)))
        }
        add(quoted(login(server)))
        if (server.port != 0 && server.port != 22) {
            add("-p")
            add(server.port.toString())
        }
    }
    return words.joinToString(" ")
}

private fun quoted(word: String) =
    if (SAFE_IN_SHELL.matches(word) && !word.startsWith("-")) word else "'" + word.replace("'", "'\\''") + "'"
