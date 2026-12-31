package app.terminal.phone.docker

import androidx.compose.foundation.layout.size
import uniffi.terminal_core.Connection
import uniffi.terminal_core.DockerImage
import uniffi.terminal_core.DockerItem
import uniffi.terminal_core.DockerNetwork
import uniffi.terminal_core.DockerService
import uniffi.terminal_core.DockerStack
import uniffi.terminal_core.DockerStored
import uniffi.terminal_core.DockerVolume

/** A line of what a sheet says: words, and under them the names they are about. */
internal data class Detail(val words: String, val names: List<String> = emptyList())

/** Something Docker keeps, such as an image or a secret: its row, what its sheet says, and its removal if it has one. */
internal class Resource(
    val id: String,
    val title: String,
    val subtitle: String,
    /** A word about its use, when Docker tells. */
    val tag: String?,
    val details: List<Detail>,
    val removal: Change?,
    /** How long ago it was made, short enough for the end of a row. */
    val since: String? = null
)

internal fun resources(kind: String, connection: Connection): List<Resource> = when (kind) {
    "images" -> connection.dockerImages().map(::image)
    "volumes" -> connection.dockerVolumes().map(::volume)
    else -> connection.dockerNetworks().map(::network)
}

private fun usedBy(names: List<String>) = if (names.isEmpty()) Detail("Not used by a container") else Detail("Used by", names)

private fun projectDetail(name: String) = Detail("Project", listOf(name))

private fun removal(id: String, title: String, detail: String, item: DockerItem) =
    Change(title, detail, "Remove", "Removing…", listOf(id)) { it.dockerRemove(item, id) }

internal fun image(image: DockerImage): Resource {
    val short = image.id.removePrefix("sha256:").take(12)
    val name = image.tags.firstOrNull()?.let(::shortImage) ?: "Untagged $short"
    return Resource(
        id = image.id,
        title = name,
        subtitle = "${image.size} · ${image.created}",
        tag = image.size,
        details = listOfNotNull(Detail("ID", listOf(short)), image.tags.takeIf { it.isNotEmpty() }?.let { Detail("Tags", it) }),
        removal = removal(image.id, "Remove $name?", "Docker refuses while a container uses it.", DockerItem.IMAGE),
        since = shortAge(image.created)
    )
}

internal fun volume(volume: DockerVolume) = Resource(
    id = volume.name,
    title = volume.name,
    subtitle = listOfNotNull(volume.project, volume.driver).joinToString(" · "),
    tag = if (volume.usedBy.isEmpty()) "Unused" else "In use",
    details = listOfNotNull(usedBy(volume.usedBy), volume.project?.let(::projectDetail)),
    removal = removal(volume.name, "Remove this volume?", "Its data is deleted for good.", DockerItem.VOLUME)
)

internal fun network(network: DockerNetwork) = Resource(
    id = network.id,
    title = network.name,
    subtitle = listOfNotNull(network.project, network.driver).joinToString(" · "),
    tag = when {
        network.builtIn -> "Built in"
        network.usedBy.isEmpty() -> "Unused"
        else -> "In use"
    },
    details = listOfNotNull(
        if (network.builtIn) Detail("Comes with Docker") else usedBy(network.usedBy),
        network.project?.let(::projectDetail)
    ),
    removal = removal(network.id, "Remove ${network.name}?", "Docker refuses while a container is joined to it.", DockerItem.NETWORK)
        .takeUnless { network.builtIn }
)

/** `services` are those of the swarm, of which the stack's own are named. */
internal fun stack(stack: DockerStack, services: List<DockerService>) = Resource(
    id = stack.name,
    title = stack.name,
    subtitle = if (stack.services == 1u) "1 service" else "${stack.services} services",
    tag = null,
    details = services.filter { it.stack == stack.name }.map { it.name }
        .let { if (it.isEmpty()) emptyList() else listOf(Detail("Services", it)) },
    removal = removeStackChange(stack)
)

internal fun stored(item: DockerStored, kind: DockerItem) = Resource(
    id = item.id,
    title = item.name,
    subtitle = "Made ${item.created}",
    tag = null,
    details = listOf(
        Detail(
            if (kind == DockerItem.SECRET) {
                "A secret that services can read. Its value can’t be seen again."
            } else {
                "A config file that Docker hands to services."
            }
        )
    ),
    removal = removeStoredChange(item, kind),
    since = shortAge(item.created)
)
