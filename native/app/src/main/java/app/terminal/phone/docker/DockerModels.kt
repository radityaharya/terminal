package app.terminal.phone.docker

import app.terminal.phone.ui.Tone
import uniffi.terminal_core.DockerContainer

/** What the containers can be filtered by. Every container is in exactly one. */
internal enum class Health(val word: String) {
    Running("Running"),
    Stopped("Stopped"),
    Unhealthy("Unhealthy")
}

internal val DockerContainer.health: Health
    get() = when {
        state == "restarting" || state == "dead" || "(unhealthy)" in status -> Health.Unhealthy
        state == "running" -> Health.Running
        else -> Health.Stopped
    }

internal val DockerContainer.isRunning get() = state == "running" || state == "restarting"

/** Exit codes that mean it was asked to stop: a clean end, or the signals `docker stop` sends. */
private val STOPPED_ON_PURPOSE = listOf("(0)", "(137)", "(143)")

/** The state as the word on a row, and how it should look. */
internal val DockerContainer.badge: Pair<String, Tone>
    get() = when {
        "(unhealthy)" in status -> "Unhealthy" to Tone.Bad
        "(health: starting)" in status -> "Starting" to Tone.Warning
        state == "running" -> "Running" to Tone.Good
        state == "paused" -> "Paused" to Tone.Warning
        state == "restarting" -> "Restarting" to Tone.Bad
        state == "created" -> "Created" to Tone.Neutral
        state == "exited" && STOPPED_ON_PURPOSE.none { it in status } -> "Crashed" to Tone.Bad
        state == "exited" -> "Stopped" to Tone.Neutral
        else -> state.replaceFirstChar(Char::uppercase) to Tone.Bad
    }

private val EXITED = Regex("""^Exited \((\d+)\) (.*)$""")

/** How long it has been so, in Docker's words without what the badge already says. */
internal val DockerContainer.since: String
    get() {
        val (code, ago) = EXITED.find(status)?.destructured
            ?: return status.substringBefore(" (health").substringBefore(" (unhealthy").trim()
        return if ("($code)" in STOPPED_ON_PURPOSE) "Stopped $ago" else "Exit code $code, $ago"
    }

private val AGE = Regex("""(\d+|an?|About an?|Less than a) (second|minute|hour|day|week|month|year)s?""")

/** Docker's words for how long, such as “Up 3 days” or “2 weeks ago”, short enough for the end of a row. */
internal fun shortAge(words: String): String? {
    val (count, unit) = AGE.find(words)?.destructured ?: return null
    val number = count.toIntOrNull() ?: if (count.startsWith("Less")) 0 else 1
    return "$number" + if (unit == "month") "mo" else unit.take(1)
}

/** What a person calls it: its Compose service, or its name. */
internal val DockerContainer.label: String get() = service ?: name

/** The image without its registry and digest, which say little on a phone. */
internal fun shortImage(image: String): String {
    if (image.startsWith("sha256:")) return image.removePrefix("sha256:").take(12)
    val path = image.substringBefore('@')
    val first = path.substringBefore('/', missingDelimiterValue = "")
    val isRegistry = '.' in first || ':' in first || first == "localhost"
    return if (isRegistry) path.substringAfter('/') else path
}

/** A port of a container. `published` is the server's port that leads to it, when one does. */
internal data class Port(val published: Int?, val inside: Int?, val text: String) {
    /** Only TCP can be carried to the phone. */
    val canOpen get() = published != null && !text.endsWith("/udp")
}

private val PUBLISHED = Regex("""^(?:.*:)?(\d+)->(\d+)/(\w+)$""")

/** Reads Docker's port words, such as `0.0.0.0:8080->80/tcp`. IPv4 and IPv6 of one port are one. */
internal fun ports(words: List<String>): List<Port> = words.map { word ->
    val match = PUBLISHED.find(word) ?: return@map Port(null, null, word)
    val (published, inside, protocol) = match.destructured
    Port(published.toIntOrNull(), inside.toIntOrNull(), "$published → $inside/$protocol")
}.distinct()

/** Containers of one Compose project, or those of none when `project` is null. */
internal data class ContainerGroup(val project: String?, val members: List<DockerContainer>) {
    val key get() = project.orEmpty()
    val running get() = members.count { it.isRunning }
    val unhealthy get() = members.count { it.health == Health.Unhealthy }
}

private fun DockerContainer.matches(query: String) = query.isEmpty() ||
    listOf(label, name, image).any { it.contains(query, ignoreCase = true) }

/** Projects by name, then the rest. Only those that pass `filter` and match `query` are listed. */
internal fun grouped(containers: List<DockerContainer>, filter: Health?, query: String = ""): List<ContainerGroup> = containers
    .filter { (filter == null || it.health == filter) && it.matches(query) }
    .groupBy { it.project }
    .map { (project, members) -> ContainerGroup(project, members.sortedBy { it.label }) }
    .sortedWith(compareBy<ContainerGroup> { it.project == null }.thenBy { it.key })
